// 4 Dec 2026 — Max: "we need to place overpayments on invoices and keep track of the over or under payments by customers".
// bank-write apply_credit / unapply_credit + the customer balances report (held / owed / overpaid / applied history).
// Plain Node: require('assert') + fs, exit 0/1.
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var root = path.join(__dirname, '..');
function rd(f) { return fs.readFileSync(path.join(root, f), 'utf8'); }
var route = rd('src/app/api/accounting/bank-write/route.js');
var br = rd('src/components/BankReviewTab.jsx');
var cbui = rd('src/components/CustomerBalances.jsx');
var pt = rd('src/components/ProfitabilityTab.jsx');
var prof = rd('src/app/api/accounting/profitability/route.js');
var elig = rd('src/lib/wave-sync-eligibility.js');
var fails = 0, passes = 0;
function t(name, fn) { try { fn(); passes++; console.log('  PASS ' + name); } catch (e) { fails++; console.log('  FAIL ' + name + ' — ' + e.message); } }
function between(s, a, b) { var i = s.indexOf(a); var j = s.indexOf(b, i + 1); assert.ok(i > 0 && j > i, 'section ' + a); return s.slice(i, j); }
var ap = between(route, "if (action === 'apply_credit') {", "if (action === 'unapply_credit') {");
var un = between(route, "if (action === 'unapply_credit') {", "if (action === 'update_match') {");

t('route: both actions need payments.match', function () { assert.ok(/action === 'apply_credit' \|\| action === 'unapply_credit' \|\| action === 'mark_review_duplicates'\) \? 'payments\.match'/.test(route)); });
t('apply: refuses a non-open credit, no customer, no deposit', function () {
  assert.ok(ap.indexOf("String(acCr.status || 'open') !== 'open'") > 0);
  assert.ok(ap.indexOf('if (!acCr.accounting_customer_id)') > 0);
  assert.ok(ap.indexOf('if (!acCr.source_transaction_id)') > 0);
});
t('apply: pending line + line used whole + approved + duplicate refused', function () {
  assert.ok(ap.indexOf('refusePending(db, [acTid])') > 0);
  assert.ok(ap.indexOf('exclusiveUseOf(db, acTid)') > 0);
  assert.ok(ap.indexOf("acTx.review_status === 'approved'") > 0);
  assert.ok(ap.indexOf("acTx.review_status === 'duplicate'") > 0);
});
t('apply: same customer, same company, dollars, live invoice', function () {
  assert.ok(ap.indexOf('acIv.accounting_customer_id !== acCr.accounting_customer_id') > 0);
  assert.ok(ap.indexOf('acIv.wave_business_id !== acSilo') > 0);
  assert.ok(ap.indexOf("toUpperCase() !== 'USD'") > 0);
  assert.ok(ap.indexOf("acRs === 'void'") > 0);
});
t('apply: never overpays the invoice, never more than the credit', function () {
  assert.ok(ap.indexOf('acAmt > acCrAmt + 0.005') > 0);
  assert.ok(ap.indexOf('acAmt > acBal + 0.005') > 0);
  assert.ok(ap.indexOf("var acPaid = Number(acIv.wave_imported_paid) || 0") > 0);
});
t('apply: a deposit can pay an invoice once (unique index, voided rows too) — refused in words', function () { assert.ok(ap.indexOf('if (acSame)') > 0 && ap.indexOf("acPays[acq].bank_transaction_id === acTid") > 0); });
t('apply: ADD-ONLY — new match + new payment on the SAME deposit; no update of any payment/match', function () {
  assert.ok(/payment_matches'\)\.insert\(/.test(ap));
  assert.ok(/accounting_invoice_payments'\)\.insert\(\{[^}]*source: 'customer_credit', bank_transaction_id: acTid/.test(ap));
  var beforeFail = ap.slice(0, ap.indexOf('if (acFail) {'));
  assert.ok(!/payment_matches'\)\.update|accounting_invoice_payments'\)\.update/.test(beforeFail), 'an existing payment/match is changed');
  assert.ok(!/\.delete\(/.test(ap));
});
t('apply: credit rows — new applied row + new rest row, original only marked superseded (guarded on still open)', function () {
  assert.ok(ap.indexOf("status: 'applied_by_payment', applied_to_invoice_id: acIv.id") > 0);
  assert.ok(ap.indexOf("amount: acRest, status: 'open'") > 0);
  assert.ok(ap.indexOf("update({ status: 'superseded', updated_by: by }).eq('id', acCr.id).or('status.is.null,status.eq.open')") > 0);
});
t('apply: refuses a credit from an over-allocated deposit', function () { assert.ok(ap.indexOf('acPre.overAllocated') > 0); });
t('apply: deposit must add up exactly as before, else everything rolled back', function () {
  assert.ok(ap.indexOf('Math.abs(roundMoney(acAfter.allocated) - roundMoney(acPre.allocated)) > 0.01') > 0);
  var rb = ap.slice(ap.indexOf('if (acFail) {'));
  ['acNew.rest', 'acNew.applied', 'acNew.pay', 'acNew.match', "update({ status: 'open', updated_by: by }).eq('id', acCr.id)"].forEach(function (k) { assert.ok(rb.indexOf(k) > 0, k); });
  assert.ok(rb.indexOf('nothing was changed') > 0);
});
t('apply: audited; recompute of the invoice', function () { assert.ok(ap.indexOf("audit(db, by, 'customer_credit_applied'") > 0 && ap.indexOf('recompute(db, acIv.id)') > 0); });
t('unapply: only customer_credit payments, not in Wave, not approved', function () {
  assert.ok(un.indexOf("ucP.source !== 'customer_credit'") > 0);
  assert.ok(un.indexOf("ucP.wave_payment_id || ucP.sync_status === 'synced'") > 0);
  assert.ok(un.indexOf("ucTx.review_status === 'approved'") > 0);
});
t('unapply: exactly one applied credit row behind the payment; new open credit added; rollback', function () {
  assert.ok(un.indexOf('ucCrs.length !== 1') > 0);
  assert.ok(un.indexOf("status: 'open', notes: 'Back from invoice") > 0);
  assert.ok(un.indexOf("update({ status: 'reversed', updated_by: by })") > 0);
  assert.ok(un.indexOf('if (ucFail) {') > 0 && un.indexOf("audit(db, by, 'customer_credit_unapplied'") > 0);
});
t('route: new code SWC-safe', function () { var x = ap + un; assert.ok(!/\b(let|const)\s/.test(x)); assert.ok(x.indexOf('=>') < 0 && x.indexOf('`') < 0 && x.indexOf('?.') < 0); });
t('unmatch + force unmatch also void applied credits of the deposit', function () {
  assert.ok(route.indexOf(".eq('source_transaction_id', bid).eq('status', 'applied_by_payment')") > 0);
  assert.ok(route.indexOf(".eq('source_transaction_id', fbid).eq('status', 'applied_by_payment')") > 0);
});
t('update_match refuses while a credit application sits on the deposit', function () { assert.ok(route.indexOf("if (!isPaymentVoid(pp) && pp.source === 'customer_credit')") > 0); });
t('Wave dry run accepts customer_credit payments', function () { assert.ok(elig.indexOf("pay.source !== 'customer_credit'") > 0); });
t('Bank Review: credit box + undo + no Update amount on a credit-made match', function () {
  assert.ok(br.indexOf("bankWrite('apply_credit'") > 0 && br.indexOf("bankWrite('unapply_credit'") > 0);
  assert.ok(br.indexOf("m.match_type !== 'credit_applied' && (") > 0);
  assert.ok(br.indexOf("wave_payment_id, source', 'id', true)") > 0);
});
t('Profitability By customer: apply/undo wired to bank-write with the bank session', function () {
  assert.ok(pt.indexOf("import { bankSessionHeaders } from '../lib/bank-visibility-client'") > 0);
  assert.ok(pt.indexOf("onApply={function (x) { return creditWrite('apply_credit', x); }}") > 0);
  assert.ok(cbui.indexOf('function ApplyCredit(props)') > 0 && cbui.indexOf('props.onUndo(a.payment_id)') > 0);
});
t('profitability route reads live customer_credit payments as applications', function () {
  assert.ok(prof.indexOf(".eq('source', 'customer_credit')") > 0 && prof.indexOf('applications: cbApps') > 0);
});

// ── behaviour of the report lib (pure) ──
function load(file) { var src = fs.readFileSync(file, 'utf8').replace(/^export /gm, ''); return new Function(src + ';\nreturn { customerBalances: customerBalances };')(); }
var NEW = load(path.join(root, 'src/lib/customer-balances.js'));
var oldFile = process.env.CB_OLD;
var base = {
  invoices: [
    { id: 'i1', invoice_number: 'A1', accounting_customer_id: 'c1', invoice_date: '2026-10-01', total_amount: 1000, amount_paid: 400, balance_due: 600, currency: 'USD', business: 'US' },
    { id: 'i2', invoice_number: 'A2', accounting_customer_id: 'c1', invoice_date: '2026-10-05', total_amount: 500, amount_paid: 700, balance_due: -200, currency: 'USD', business: 'US' },
    { id: 'i3', invoice_number: 'B1', accounting_customer_id: 'c2', invoice_date: '2026-11-01', total_amount: 300, amount_paid: 0, balance_due: 300, currency: 'USD', business: 'US' }
  ],
  credits: [{ id: 'k1', accounting_customer_id: 'c1', amount: 50, status: 'open', source_transaction_id: 't1', created_at: '2026-11-02' }, { id: 'k2', accounting_customer_id: 'c1', amount: 20, status: 'applied_by_payment', applied_to_invoice_id: 'i1', source_transaction_id: 't1', created_at: '2026-11-03' }],
  unapplied: [], customerNames: { c1: 'One', c2: 'Two' }, today: '2026-12-04'
};
t('lib: applied_by_payment credit is NOT subtracted again (it is inside amount_paid)', function () {
  var r = NEW.customerBalances(base); var c1 = r.customers.filter(function (c) { return c.customer_id === 'c1'; })[0];
  assert.strictEqual(c1.owed_cents, 60000); assert.strictEqual(c1.held_cents, 5000);
  assert.strictEqual(c1.owed[0].credit_applied_cents, 0);
});
t('lib: overpaid invoice counted in over_cents (to check), never in owed/held', function () {
  var r = NEW.customerBalances(base); var c1 = r.customers.filter(function (c) { return c.customer_id === 'c1'; })[0];
  assert.strictEqual(c1.over_cents, 20000); assert.strictEqual(r.totals.over_cents, 20000); assert.strictEqual(c1.recon.length, 1);
});
t('lib: applications listed as history per customer, never change held/owed', function () {
  var withApps = Object.assign({}, base, { applications: [{ id: 'p9', accounting_customer_id: 'c1', accounting_invoice_id: 'i1', invoice_number: 'A1', amount: 20, payment_date: '2026-11-03', bank_transaction_id: 't1' }] });
  var a = NEW.customerBalances(base), b = NEW.customerBalances(withApps);
  assert.strictEqual(a.totals.held_cents, b.totals.held_cents); assert.strictEqual(a.totals.owed_cents, b.totals.owed_cents);
  assert.strictEqual(b.totals.applied_cents, 2000);
  var c1 = b.customers.filter(function (c) { return c.customer_id === 'c1'; })[0]; assert.strictEqual(c1.applied.length, 1); assert.strictEqual(c1.applied[0].number, 'A1');
});
t('lib: same held / owed / to-check as the live version on the same data (no calculation change)', function () {
  if (!oldFile) { console.log('    (CB_OLD not set — compared against nothing)'); return; }
  var OLD = load(oldFile);
  var a = OLD.customerBalances(base), b = NEW.customerBalances(base);
  ['held_cents', 'owed_cents', 'owed_partly_cents', 'owed_unpaid_cents', 'recon_count', 'unidentified_cents'].forEach(function (k) { assert.strictEqual(b.totals[k], a.totals[k], k); });
  assert.deepStrictEqual(b.customers.map(function (c) { return [c.customer_id, c.held_cents, c.owed_cents, c.recon.length]; }), a.customers.map(function (c) { return [c.customer_id, c.held_cents, c.owed_cents, c.recon.length]; }));
});

// ── independent review fixes (4 Dec) ──
t('review R1: a credit whose payment was voided elsewhere can be restored (add-only), listed in the report', function () {
  assert.ok(un.indexOf('if (ucVoidAlready) {') > 0 && un.indexOf("'Credit restored: its payment '") > 0);
  assert.ok(prof.indexOf('cbOrphans.push(') > 0 && cbui.indexOf('Restore credit') > 0);
});
t('review R2: undo refused while a push is in progress or failed with an error', function () { assert.ok(un.indexOf("ucP.sync_status === 'syncing'") > 0 && un.indexOf('ucP.sync_error') > 0); });
t('review R4: rollbacks only restore rows still as this request left them', function () {
  assert.ok(ap.indexOf(".eq('id', acCr.id).eq('status', 'superseded')") > 0);
  assert.ok(un.indexOf(".eq('id', ucP.id).eq('sync_status', 'void').eq('voided_by', by)") > 0);
});
t('review R5: invoice re-checked after the write (never paid past its total)', function () { assert.ok(ap.indexOf('would be paid past its total') > 0); });
t('review R6: the credit transaction uses free remainder before parked no-name money', function () {
  assert.ok(rd('sql/bank-remainder-credit-atomic.sql').includes('needed := greatest(0,amount-free)'));
});
t('review R8: undo stops when the deposit cannot be read', function () { assert.ok(un.indexOf('Could not read the bank deposit') > 0); });
t('ledger labels credit payments in words', function () { assert.ok(rd('src/components/CustomerLedger.jsx').indexOf("p.source === 'customer_credit' ? 'Customer credit") > 0); });
t('lib: orphans listed with their own total, never in held/owed', function () {
  var r = NEW.customerBalances(Object.assign({}, base, { orphans: [{ payment_id: 'p1', accounting_customer_id: 'c2', accounting_invoice_id: 'i3', invoice_number: 'B1', amount: 25, payment_date: '2026-11-20', bank_transaction_id: 't9' }] }));
  var r0 = NEW.customerBalances(base);
  assert.strictEqual(r.totals.orphan_cents, 2500); assert.strictEqual(r.totals.held_cents, r0.totals.held_cents); assert.strictEqual(r.totals.owed_cents, r0.totals.owed_cents);
});

console.log('\n' + passes + ' passed, ' + fails + ' failed');
process.exit(fails ? 1 : 0);

// 3 Dec 2026 — Max: "I should be able to apply an overpayment as a credit to the customer directly from the payment without
// having to uncategorize it." Bank Review gets a "Move to customer credit" box; bank-write gets remainder_to_credit.
// Plain Node: require('assert') + fs, exit 0/1.
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var root = path.join(__dirname, '..');
var route = fs.readFileSync(path.join(root, 'src/app/api/accounting/bank-write/route.js'), 'utf8');
var ui = fs.readFileSync(path.join(root, 'src/components/BankReviewTab.jsx'), 'utf8');
var fails = 0, passes = 0;
function t(name, fn) { try { fn(); passes++; console.log('  PASS ' + name); } catch (e) { fails++; console.log('  FAIL ' + name + ' — ' + e.message); } }

var a0 = route.indexOf("if (action === 'remainder_to_credit') {");
var a1 = route.indexOf("if (action === 'apply_credit') {", a0); // 4 Dec: apply_credit now follows remainder_to_credit
if (a1 < 0) { a1 = route.indexOf("if (action === 'update_match') {", a0); }
var act = route.slice(a0, a1);

t('route: action exists, before update_match', function () { assert.ok(a0 > 0 && a1 > a0); });
t('route: needs payments.match', function () { assert.ok(/action === 'update_match' \|\| action === 'remainder_to_credit' (\|\| action === '\w+' )*\|\| action === 'mark_review_duplicates'\) \? 'payments\.match'/.test(route)); });
t('route: pending lines refused', function () { assert.ok(/PENDING_GUARDED = \{[^}]*remainder_to_credit: 1/.test(route)); });
t('route: line used whole (vendor refund / cash) refused', function () { assert.ok(route.indexOf("action === 'update_match' || action === 'remainder_to_credit') {") > 0); });
t('route: refuses approved, duplicate, money-out', function () {
  assert.ok(act.indexOf("review_status === 'approved'") > 0);
  assert.ok(act.indexOf("review_status === 'duplicate'") > 0);
  assert.ok(act.indexOf("direction === 'out'") > 0);
});
t('route: customer must exist and be in the same company', function () {
  assert.ok(act.indexOf("from('accounting_customers')") > 0);
  assert.ok(act.indexOf('rcTx.wave_business_id !== rcCu.wave_business_id') > 0);
});
t('route: a deposit categorized as one whole is refused (no double count)', function () { assert.ok(act.indexOf('if (!rcPre.hasPiecewise)') > 0); });
t('route: amount capped at free remainder + usable parked money', function () {
  assert.ok(act.indexOf('rcAvail = roundMoney(rcFree + rcParkedSum)') > 0);
  assert.ok(act.indexOf('rcAmt > rcAvail + 0.01') > 0);
});
t('route: only parked rows with no customer or the same customer are used', function () { assert.ok(act.indexOf('!u.accounting_customer_id || u.accounting_customer_id === rcCust') > 0); });
t('route: credit written first, open, tied to the deposit', function () {
  var i = act.indexOf("from('customer_credits').insert"); assert.ok(i > 0);
  assert.ok(i < act.indexOf("update({ status: 'moved_to_credit'"));
  assert.ok(/source_transaction_id: rcTid, amount: rcAmt, status: 'open'/.test(act));
});
t('route: used parked rows kept (moved_to_credit), never deleted', function () {
  assert.ok(act.indexOf("status: 'moved_to_credit'") > 0);
  assert.ok(!/\.delete\(/.test(act));
});
t('route: partly used parked row leaves the rest parked', function () { assert.ok(act.indexOf('Still parked after') > 0); });
t('route: re-checks over-allocation after writing and rolls everything back', function () {
  assert.ok(act.indexOf('rcAfter.overAllocated') > 0);
  var rb = act.slice(act.indexOf('if (rcFail) {'));
  assert.ok(rb.indexOf("update({ status: 'open', updated_by: by })") > 0);
  assert.ok(rb.indexOf("from('customer_credits').update({ status: 'void'") > 0);
  assert.ok(rb.indexOf('nothing was changed') > 0);
});
t('route: never touches the invoice match or payment rows', function () {
  assert.ok(act.indexOf('payment_matches') < 0);
  assert.ok(act.indexOf('accounting_invoice_payments') < 0);
});
t('route: only an unreviewed + now complete row becomes reviewed; audited', function () {
  assert.ok(act.indexOf("rcTx.review_status === 'unreviewed' && rcAfter && rcAfter.complete") > 0);
  assert.ok(act.indexOf("audit(db, by, 'deposit_remainder_to_credit'") > 0);
});
t('route: SWC-safe (no let/const/arrow/template) inside the new action', function () {
  assert.ok(!/\b(let|const)\s/.test(act)); assert.ok(act.indexOf('=>') < 0); assert.ok(act.indexOf('`') < 0); assert.ok(act.indexOf('?.') < 0);
});

t('ui: parked + credit rows loaded with their customer', function () {
  assert.ok(ui.indexOf("fetchAllRows('unapplied_deposits', 'id, bank_transaction_id, amount, status, accounting_customer_id'") > 0);
  assert.ok(ui.indexOf("fetchAllRows('customer_credits', 'id, source_transaction_id, amount, status, accounting_customer_id'") > 0);
  assert.ok(ui.indexOf('setParkedByTxn(parkedBy)') > 0);
});
t('ui: Matched box "unallocated" uses the full allocation, not invoice matches only', function () {
  var i = ui.indexOf('var ci = creditInfo(sel); var al = ci.alloc;'); assert.ok(i > 0);
  assert.ok(ui.indexOf('var matchedSum = (matchesByTxn[sel.id] || []).reduce') < 0, 'old matched-only sum still present');
});
t('ui: button calls remainder_to_credit, hidden for whole-categorized / money-out / approved / duplicate', function () {
  assert.ok(ui.indexOf("bankWrite('remainder_to_credit'") > 0);
  assert.ok(ui.indexOf("mayMatch && !isLocked(sel) && !isReviewDuplicate(sel) && sel.direction !== 'out' && (function () {") > 0);
  assert.ok(ui.indexOf('if (!ci.alloc.hasPiecewise || !(ci.available > 0.005)) { return null; }') > 0);
});
t('ui: default customer = matched invoice customer', function () { assert.ok(ui.indexOf('defCust = mi.accounting_customer_id') > 0); });

// The live case (deposit 13,000 / invoice AMERICA 1804 / 2,120.08 parked with no customer) with the shared math.
var pmSrc = fs.readFileSync(path.join(root, 'src/lib/payment-matching.js'), 'utf8').replace(/^export /gm, '');
var pm = new Function(pmSrc + ';\nreturn { summarizeBankAllocation: summarizeBankAllocation };')();
t('math: live case (13,000 deposit, 10,879.92 paid, 2,120.08 parked) is fully allocated before and after the move', function () {
  var pay = [{ amount: 10879.92, voided: false, sync_status: 'pending_wave_sync' }];
  var before = pm.summarizeBankAllocation({ total: 13000, payments: pay, splits: [], unapplied: [{ amount: 2120.08, status: 'open' }], credits: [] });
  assert.ok(before.complete && Math.abs(before.remaining) < 0.005, 'before ' + JSON.stringify(before));
  var after = pm.summarizeBankAllocation({ total: 13000, payments: pay, splits: [], unapplied: [{ amount: 2120.08, status: 'moved_to_credit' }], credits: [{ amount: 2120.08, status: 'open' }] });
  assert.ok(after.complete && Math.abs(after.remaining) < 0.005, 'after ' + JSON.stringify(after));
  var partial = pm.summarizeBankAllocation({ total: 13000, payments: pay, splits: [], unapplied: [{ amount: 2120.08, status: 'moved_to_credit' }, { amount: 1120.08, status: 'open' }], credits: [{ amount: 1000, status: 'open' }] });
  assert.ok(partial.complete, 'partial ' + JSON.stringify(partial));
  var double = pm.summarizeBankAllocation({ total: 13000, payments: pay, splits: [], unapplied: [{ amount: 2120.08, status: 'open' }], credits: [{ amount: 2120.08, status: 'open' }] });
  assert.ok(double.overAllocated, 'counting parked + credit twice must read over-allocated');
});

console.log('\n' + passes + ' passed, ' + fails + ' failed');
process.exit(fails ? 1 : 0);

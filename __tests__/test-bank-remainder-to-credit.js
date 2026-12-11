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
// Real PostgreSQL coverage of guards, historical preservation and rollback lives in
// sql-bank-remainder-credit.mjs. This slice checks the route entry point.
t('route: verified actor and filtered DB are passed to the atomic operation', function () {
  assert.ok(act.includes('requestRemainderCredit(db, by, body'));
  assert.ok(!['.insert(', '.update(', '.delete('].some(method => act.includes(method)));
});
t('route: the atomic helper enforces private account and reporting window before the RPC', function () {
  var helper = fs.readFileSync(path.join(root, 'src/lib/bank-remainder-credit-server.js'), 'utf8');
  assert.ok(helper.includes('isPrivateRow(row.data, access)'));
  assert.ok(helper.includes('windowFloorFor(db, ctx)'));
  assert.ok(helper.includes("db.rpc('hub_remainder_to_credit'"));
  assert.ok(helper.includes("outcome is unconfirmed"));
});
t('route: SWC-safe (no let/const/arrow/template) inside the new action', function () {
  assert.ok(!/\b(let|const)\s/.test(act)); assert.ok(act.indexOf('=>') < 0); assert.ok(act.indexOf('`') < 0); assert.ok(act.indexOf('?.') < 0);
});

t('ui: parked + credit rows loaded with their customer', function () {
  assert.ok(ui.indexOf("fetchAllRows('unapplied_deposits', 'id, bank_transaction_id, amount, status, accounting_customer_id, customer_id, business_id, wave_business_id'") > 0);
  assert.ok(ui.indexOf("fetchAllRows('customer_credits', 'id, source_transaction_id, amount, status, accounting_customer_id'") > 0);
  assert.ok(ui.indexOf('setParkedByTxn(parkedBy)') > 0);
});
t('ui: Matched box "unallocated" uses the full allocation, not invoice matches only', function () {
  var i = ui.indexOf('var ci = creditInfo(sel); var al = ci.alloc;'); assert.ok(i > 0);
  assert.ok(ui.indexOf('var matchedSum = (matchesByTxn[sel.id] || []).reduce') < 0, 'old matched-only sum still present');
});
t('ui: button calls remainder_to_credit, hidden for whole-categorized / money-out / approved / duplicate', function () {
  assert.ok(ui.indexOf("bankWrite('remainder_to_credit'") > 0);
  assert.ok(ui.includes("if (isLocked(sel) || isReviewDuplicate(sel) || sel.direction !== 'in') return null;"));
  assert.ok(ui.includes('Check request') && ui.includes('Retry same request'));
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

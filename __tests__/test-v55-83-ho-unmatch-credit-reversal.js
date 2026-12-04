// ============================================================
// v55.83-HO — unmatch must reverse the overpayment customer credit.
//
// Bug (paired with HN): unmatch() voided the invoice payment + payment_matches and
// recomputed the invoice balance, but left the overpayment customer_credits row "open"
// → the customer kept a phantom credit they never had.
//
// Fix: unmatch() now voids customer_credits WHERE source_transaction_id = t.id AND
// status = 'open' (source_transaction_id is set ONLY by the overpayment credit path, so
// the scope is exact). Non-fatal, like the payment_matches void.
//
// Intentional NON-fix (Codex-agreed): unapplied_deposits created by the rare
// overpayment-with-no-customer fallback share bank_transaction_id with manually-created
// unapplied deposits, so they are NOT auto-voided on unmatch (would risk clobbering a real
// manual deposit). This test documents that decision so it isn't "fixed" wrongly later.
//
// Source-wiring test: the void-on-unmatch is a DB-update chain inside the component, so we
// lock the wiring rather than execute Supabase.
// ============================================================

var assert = require('assert');
var fs = require('fs');
var path = require('path');

var failures = [];
function ok(label, cond, hint) {
  if (cond) console.log('✓ ' + label);
  else { failures.push(label + (hint ? ' — ' + hint : '')); console.log('✗ ' + label + (hint ? ' — ' + hint : '')); }
}

var bank = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'BankReviewTab.jsx'), 'utf8');
// v55.83-IS: unmatch moved to the service-role route (RLS-proof) — assert the credit reversal there.
var route = fs.readFileSync(path.join(__dirname, '..', 'src', 'app', 'api', 'accounting', 'bank-write', 'route.js'), 'utf8');
var umStart = route.indexOf("if (action === 'unmatch')");
ok('0: server unmatch handler exists', umStart > -1);
// runner-clean: the handler grew (JP silo guard, NI split teardown) — take the WHOLE handler, up to the next action.
var umEnd = route.indexOf("if (action === '", umStart + 10);
var unmatchSrc = route.substring(umStart, umEnd > umStart ? umEnd : umStart + 6000);

// 1. server unmatch reverses the overpayment credit, scoped correctly
ok('1a: unmatch voids customer_credits',
  unmatchSrc.indexOf("from('customer_credits')") > -1 && /status: 'void'/.test(unmatchSrc));
ok('1b: scoped by source_transaction_id (the overpayment-only tag)',
  /eq\('source_transaction_id', bid\)/.test(unmatchSrc));
ok('1c: only reverses still-open credits',
  /from\('customer_credits'\)\.update\(\{ status: 'void' \}\)\.eq\('source_transaction_id', bid\)\.eq\('status', 'open'\)/.test(unmatchSrc));
ok('1d: the credit reversal is non-fatal (cannot break unmatch)',
  /try \{ await db\.from\('customer_credits'\)[\s\S]{0,160}catch \(eC\)/.test(unmatchSrc));
// 1e: the client UI delegates unmatch to the service route (no direct client credit writes)
ok('1e: BankReviewTab.unmatch delegates to bankWrite("unmatch")', /bankWrite\('unmatch'/.test(bank));

// 2. the overpayment credit insert stamps source_transaction_id so the scope above is valid.
// v55.83-IP: the match/credit write moved server-side (RLS bypass) — assert it there.
ok('2a: overpayment credit insert stamps source_transaction_id: t.id (server-side)',
  /customer_credits[\s\S]{0,400}source_transaction_id:\s*t\.id/.test(fs.readFileSync(path.join(__dirname, '..', 'src', 'app', 'api', 'accounting', 'bank-write', 'route.js'), 'utf8')));

// 3. unapplied_deposits on unmatch. HO originally left them alone; v55.83-NI (commit 190494b7, Max's
// $10,000 deposit 271758, see test-v55-83-ni-unmatch-splits.js NI2) deliberately changed that: unmatch
// now voids the transaction's parks, but ONLY the still-OPEN ones — applied / moved rows are never touched.
ok('3a: unmatch voids unapplied_deposits only while still OPEN (NI) — never a blanket void by bank_transaction_id',
  /from\('unapplied_deposits'\)\.update\(\{ status: 'void' \}\)\.eq\('bank_transaction_id', bid\)\.eq\('status', 'open'\)/.test(unmatchSrc) &&
  (unmatchSrc.match(/from\('unapplied_deposits'\)/g) || []).length === 1);

console.log('');
if (failures.length === 0) {
  console.log('✅ All v55.83-HO unmatch credit-reversal tests passed');
  process.exit(0);
} else {
  console.log('❌ ' + failures.length + ' tests FAILED:');
  failures.forEach(function (f) { console.log('   - ' + f); });
  process.exit(1);
}

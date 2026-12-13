// ═══════════════════════════════════════════════════════════════════════════
// v55.83-QA — Category dropdown on every All-Transactions row + create a
// bill straight from a transaction.
//
// Max (Nov 7, 11:32, screenshot of 📑 All Transactions): "we need to be able
// to enter categories and also attach it to a bill from here."
// ═══════════════════════════════════════════════════════════════════════════
var fs = require('fs');
var path = require('path');
var R = function (p) { return fs.readFileSync(path.join(__dirname, '..', p), 'utf8'); };
var pass = 0, fail = 0;
function ok(name, cond) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ FAIL: ' + name); }
}
console.log('QA — row category dropdown + bill-from-transaction');

var at = R('src/components/AllTransactionsTab.jsx');

ok('1a: the Category column is a DROPDOWN on every row — one pick runs the same engine as bulk (whitelist, rule learned, Wave ride-along)',
  // QZ2 (review, Max Nov 8 12:00) superseded the exact call: the same engine, plus
  // single_pick:true so ONE person-picked row is finished like Bank Review and
  // reaches the ClickBooks ledger. Same intent — realigned, not dropped.
  /api\('bulk_classify', \{ ids: \[t\.id\], classification: key, single_pick: true \}\)/.test(at) &&
  // v55.83-AHI (changed on purpose — Max 13 Dec, plan A: ONE picker on every screen): the dropdown / bar now come from CategoryPicker.jsx
  /onPick=\{function \(k\) \{ setCatOne\(t, k\); \}\}/.test(at) && /<CategorySelect cats=\{cats\} value=\{t\.classification \|\| ''\}/.test(at));
ok('1b: picking Transfer on a row immediately offers the other leg (openTransfer), and says it never counts as income/spending',
  // CHANGED ON PURPOSE (v55.83-AHL, Max 13 Dec — transfers the Wave / QuickBooks way): paired by itself when exactly one line fits, otherwise the other leg is offered at once
  /if \(pairedBy\(j, t\.id\)\)[\s\S]{0,300}else \{ toast\.success\('Marked as a TRANSFER — never income, never spending\.[\s\S]{0,160}openTransfer\(t\); \}/.test(at));
ok('1c: a PAIRED transfer row keeps its locked ↔ chip (no dropdown to accidentally break the pair)',
  /\{t\.transfer \? <span className="px-1\.5 py-0\.5 rounded text-\[9px\] font-extrabold" style=\{\{ background: '#dbeafe', color: '#1e40af' \}\}>↔ transfer<\/span>/.test(at));

// superseded (v55.83-AFX, Max 10 Dec 2026: 'Yes, block it' — only validated bills are paid from a bank line): the old 2a/2b/2c pinned
// 'create the bill AND record this payment in one click'. A new bill starts NOT validated, so the screen now saves the bill only and the
// bank line stays free until the bill is validated and paid in Bills. The checks below pin that new behaviour (the server refusal itself
// is proven at runtime in test-v55-83-bank-pay-validated-only.js).
var cbQA = at.substring(at.indexOf('function createBillFromTxn()'), at.indexOf('function billsApi('));
ok('2a: ➕ Create bill from this transaction lives in the BILL match modal only (money-out); it saves the bill and no longer records a payment (AFX)',
  /mPanel\.kind === 'bill' && <button onClick=\{createBillFromTxn\}/.test(at) &&
  /action: 'save_bill'/.test(cbQA) && cbQA.indexOf("'record_payment'") < 0);
ok('2b: the created bill is prefilled FROM the transaction — vendor, date, amount; txn category travels; the bank line is NOT allocated',
  /vendor_name: vend, bill_date: t\.posted_date \|\| t\.date, total_amount: t\.amount_abs/.test(cbQA) &&
  /category: t\.classification \|\| ''/.test(cbQA) && cbQA.indexOf('bank_transaction_id') < 0);
ok('2c: no merchant name → clear refusal (never a nameless vendor bill); the user is told the bill is NOT paid yet and to validate it first',
  /This transaction has no merchant name — add the bill in the Bills tab instead\./.test(cbQA) &&
  /It is NOT marked paid yet: only validated bills can be paid/.test(cbQA) && /Validate it in 🧾 Bills, then press Pay there and pick this bank line/.test(cbQA));
// superseded (v55.83-WX): bill rules first, then the same vendor memory (bill-rules-server categoryForNewBill → suggestCategory)
ok('2d: server-side save_bill still fills the vendor\'s REMEMBERED category when none given and no bill rule fits (PJ memory)',
  /wxPick = await categoryForNewBill\(db, wxBill, wxLines\)/.test(R('src/app/api/accounting/bills/route.js')) && /mem = await suggestCategory\(db, bill && bill\.vendor_name\)/.test(R('src/lib/bill-rules-server.js')));

console.log('');
console.log('QA: ' + pass + ' passed, ' + fail + ' failed');
if (fail > 0) process.exit(1);

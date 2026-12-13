// ═══════════════════════════════════════════════════════════════════════════
// v55.83-QM — Max's 13:27→15:33 batch:
//  13:27 categories on the fly from the dropdown
//  13:30 unmatch after matching; split incl. uncategorized remainder
//  13:33/15:03 "there are duplicates.. help" — relink copies
//  15:03 search looks at ANY data on the line
//  15:08 "it wont apply" — the reason now shows IN the popup; unmatch to redo
//  15:17 deleted invoice stayed matched on All Transactions
//  15:24 discounts on invoices
//  15:33 All Invoices: matching there too + clickable cards
// ═══════════════════════════════════════════════════════════════════════════
var fs = require('fs');
var path = require('path');
var R = function (p) { return fs.readFileSync(path.join(__dirname, '..', p), 'utf8'); };
var pass = 0, fail = 0;
function ok(name, cond) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ FAIL: ' + name); }
}
console.log('QM — unmatch · duplicates · invoice-side matching · visibility of errors');

var at = R('src/components/AllTransactionsTab.jsx');
var er = R('src/app/api/accounting/expense-rules/route.js');
var bills = R('src/app/api/accounting/bills/route.js');

ok('1: ⊘ UNMATCH on every matched/partial row AND "↩ unmatch all & start over" in the popup — bank-write unmatch (voided + logged, never deleted); Wave-pushed asks once then force path names what to delete in Wave',
  /doUnmatch\(t\); \}\} title="Unmatch — reverse ALL matches/.test(at) &&
  /action: force \? 'force_unmatch_wave' : 'unmatch'/.test(at) &&
  /↩ unmatch all & start over/.test(at));
ok('2: the failure REASON shows INSIDE the match popup (red banner), and network failures are caught — "apply did nothing" is impossible now',
  /\{mErr && <div className="mb-1 rounded p-1\.5/.test(at) &&
  /Could not reach the matching service/.test(at) &&
  /setMErr\(\(j && j\.error\) \|\| 'Match failed — no reason given by the server\.'\)/.test(at));
ok('3: ➕ new category… lives in the row dropdown — created on the spot (expense kind, retype later in 🏷), then applied to that transaction',
  // v55.83-AHI (changed on purpose — Max 13 Dec, plan A: ONE picker on every screen): the dropdown / bar now come from CategoryPicker.jsx
  /<option value="__new__">➕ new category…<\/option>/.test(require('fs').readFileSync(require('path').join(__dirname, '..', 'src/components/CategoryPicker.jsx'), 'utf8')) &&
  /allowNew=\{true\} onNew=\{function \(\) \{ setCatOne\(t, '__new__'\); \}\}/.test(at) &&
  /key === '__new__'/.test(at) && /api\('save_category', \{ label: nm\.trim\(\), kind: 'expense' \}\)/.test(at));
ok('4a: 🧹 Find duplicates — groups identical lines (account|date|amount|direction|text), KEEPS the copy carrying work, extras go to bank-write mark_review_duplicates (server re-verifies + refuses protected rows)',
  /function scanDuplicates\(\)/.test(at) &&
  /if \(\(t1\.matched \|\| t1\.verified \|\| t1\.classification\) && !\(keep\.matched \|\| keep\.verified \|\| keep\.classification\)\) \{ keep = t1; \}/.test(at) &&
  /action: 'mark_review_duplicates', duplicate_transaction_ids: ids/.test(at));
ok('4b: marked duplicates vanish from EVERY list and EVERY total — all_transactions (all 3 schema tiers), verification, period_stats spending, cashflow',
  // RC: all_transactions keeps rows with NO status too (or(review_status null | neq duplicate)) — realigned
  // (the 3 schema tiers now share ONE paged reader, pageTx, called three times)
  (er.split("neq('review_status', 'duplicate')").length + er.split("review_status.neq.duplicate").length - 2) >= 3 &&
  er.split('await pageTx(').length === 4 &&
  // runner-clean realign — period_stats spending/income: 4eacc8a2 ("Show all KTC bank and card activity by account") rebuilt the
  // query as bankQuery (both the paid-comparison and the normal branch share it) and dropped the QM comment; the duplicate
  // exclusion itself is unchanged: rows with no status OR any status except 'duplicate'.
  /var bankQuery = db\.from\('bank_transactions'\)\s*\.select\('id, date, posted_date, amount_abs, [^']*'\)\s*\.eq\('wave_business_id', US_WAVE_BUSINESS_ID\)\.in\('direction', \['in', 'out'\]\)\s*\.or\('review_status\.is\.null,review_status\.neq\.duplicate'\);/.test(bills) &&
  // cashflow (\r?\n: the Windows worktree checks out CRLF)
  /\.neq\('review_status', 'duplicate'\) \/\/ v55\.83-QM — duplicates never count\r?\n/.test(bills));
ok('5: search looks at ANY data on the line — description, full text, date, account, amount, category label, status words (matched/transfer/advance/rtm/verified)',
  // RC widened the haystack (US dates, comma amounts, every word) — realigned
  // runner-clean realign — 94f43cf7 ("fix(bank): WC pending reconciliation and transaction search") moved the haystack into
  // src/lib/transaction-search.js (transactionSearchText); All Transactions filters through matchesTransaction()
  /if \(!matchesTransaction\(t, q, wholeWords, labelOf\)\) \{ return false; \}/.test(at) &&
  /return \[t\.who, t\.who_full, t\.date, dateUS, t\.account, amount, \(labels \|\| \{\}\)\[t\.classification\] \|\| t\.classification,/.test(R('src/lib/transaction-search.js')) &&
  /t\.matched \? 'matched'/.test(R('src/lib/transaction-search.js')) && /t\.transfer \? 'transfer'/.test(R('src/lib/transaction-search.js')) &&
  /t\.advance \? 'advance'/.test(R('src/lib/transaction-search.js')) && /t\.verified \? 'verified'/.test(R('src/lib/transaction-search.js')) &&
  /t\.third_party \? 'rtm paid through '/.test(R('src/lib/transaction-search.js')));

var ai = R('src/components/AccountingInvoicesTab.jsx');
ok('6: deleting an invoice RELEASES its bank matches on BOTH delete paths — payments voided (never hard-deleted), deposits reopen unmatched, said in the confirm and the toast',
  // runner-clean realign — v55.83-UM (15e464e9, Max 18 Nov): the browser no longer deletes invoices. BOTH delete paths (plain
  // lifecycle Delete + delete-with-Wave) call the ONE locked database step hub_invoice_lifecycle: an invoice with ANY payment
  // record is refused (payments are never deleted or silently voided — unmatch first), and every bank line still pointing at it
  // is released back to unmatched / unreviewed in the same step; the confirm and the toast say so.
  /db\.rpc\('hub_invoice_lifecycle', \{ p: \{ kind: kind, action: action/.test(R('src/app/api/accounting/invoice-lifecycle/route.js')) &&
  /db\.rpc\('hub_invoice_lifecycle', \{ p: \{ kind: 'invoice', action: 'delete', id: hubId[^}]*after_wave_delete: true/.test(R('src/app/api/wave/delete-invoice/route.js')) &&
  /PERFORM 1 FROM public\.accounting_invoice_payments ap WHERE ap\.accounting_invoice_id = v_id FOR UPDATE;\s*GET DIAGNOSTICS v_n = ROW_COUNT;\s*IF v_n > 0 THEN RETURN jsonb_build_object\('ok', false, 'code', 'payments'/.test(R('sql/v55-83-UM-invoice-delete.sql')) &&
  /UPDATE public\.bank_transactions SET matched_invoice_id = NULL, review_status = 'unreviewed' WHERE matched_invoice_id::text = v_id::text;/.test(R('sql/v55-83-UM-invoice-delete.sql')) &&
  /Any bank deposits matched to it are RELEASED back to unmatched/.test(ai) &&
  /lcServer\('delete', row\)\.then\(function \(j\) \{\s*if \(j\.released > 0\) \{ toast\.success\(j\.released \+ ' bank match\(es\) released back to unmatched\.'\); \}/.test(ai));
ok('7: discounts = a NEGATIVE line (− add discount line) — totals, balances, reports and the Wave push stay exact with zero special cases',
  /− add discount line/.test(ai) && /unit_price: '-0\.00'/.test(ai));

var bb = R('src/components/BusinessBooksTab.jsx');
ok('8a: All Invoices cards are CLICKABLE — each filters the table below (the underlying data), with an outline on the active one',
  bb.split('cursor-pointer').length >= 6 && /outline: statusFilter === 'open' \? '2px solid #0369a1' : 'none'/.test(bb));
ok('8b: 🔗 match on every open USD invoice — invoice_match_candidates lists deposits with UNAPPLIED money (duplicates excluded, transfers excluded), the write stays bank-write match_invoice, errors shown in the modal',
  /action: 'invoice_match_candidates', invoice_id: r\.id/.test(bb) &&
  /action: 'match_invoice', txn: c0\.txn, invoice: mInv\.invoice/.test(bb) &&
  /\{mErr2 && <div/.test(bb) &&
  /\.neq\('pending', true\)\.neq\('review_status', 'duplicate'\)/.test(bills) &&
  /is\('transfer_group_id', null\)/.test(bills.split("action === 'invoice_match_candidates'")[1].split("action === 'deposit_match_candidates'")[0]));

console.log('');
console.log('QM: ' + pass + ' passed, ' + fail + ' failed');
if (fail > 0) process.exit(1);

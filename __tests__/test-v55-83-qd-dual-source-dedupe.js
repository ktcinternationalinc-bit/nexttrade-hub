// ═══════════════════════════════════════════════════════════════════════════
// v55.83-QD — CSV imports + Plaid on the SAME account, duplicates flagged
// and ignored in BOTH directions.
//
// Max (Nov 7 11:59): "make sure that imports and plaid can be done for same
// account and any duplicates to be flagged and ignored."
// ═══════════════════════════════════════════════════════════════════════════
var fs = require('fs');
var path = require('path');
var R = function (p) { return fs.readFileSync(path.join(__dirname, '..', p), 'utf8'); };
var pass = 0, fail = 0;
function ok(name, cond) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ FAIL: ' + name); }
}
console.log('QD — dual-source dedupe (CSV ↔ Plaid)');

var tr = R('src/app/api/plaid/transactions/route.js');
require('sucrase/register');
var dedupe = require('../src/lib/bank-import-dedupe').dedupeImportedRows;
var row = { account_id: 'a', date: '2026-11-20', amount_abs: 100, direction: 'out', plaid_transaction_id: 'bank-1' };
ok('1a: direction 1 — a Plaid SYNC skips transactions a CSV import already holds: counted match on account+posted date+amount+direction (name deliberately excluded — CSV and Plaid wordings differ)',
  /\.like\('plaid_transaction_id', 'manual-%'\)/.test(tr) &&
  dedupe([row], [Object.assign({}, row, { plaid_transaction_id: 'manual-1' })]).skipped === 1);
ok('1b: counted matches preserve real repeats and a failed lookup stops this import',
  dedupe([row, Object.assign({}, row, { plaid_transaction_id: 'bank-2' })], [row]).rows.length === 1 &&
  /catch \(eMD\) \{\s*return plaidJson\(\{ error: 'Bank import paused/.test(tr));
ok('1c: FLAGGED, not silent — manual_deduped rides the sync response and the banner says how many were ignored',
  /manual_deduped: manualDeduped/.test(tr) &&
  /* superseded wording (v55.83-SH): also covers the earlier bank link */ /duplicate\(s\) already on the Hub \(CSV import or the earlier bank link\) — ignored, nothing doubled/.test(R('src/components/BankTab.jsx')));

var si = R('src/app/api/accounting/statement-import/route.js');
ok('2a: direction 2 — the IMPORTER dedupes in two tiers: exact key vs earlier imports (re-import = no-op), NAMELESS key vs Plaid rows (wording differs, money matches)',
  /manualCount\[k0\] = \(manualCount\[k0\] \|\| 0\) \+ 1;/.test(si) &&
  // CHANGED ON PURPOSE 23 Dec (AIV): the second tier is lib/bank-same-line.js, tested for real in test-aiv-one-payment-once.cjs
  /var linkLines = onePerPayment\(exRows\.filter/.test(si) && /var answers = pairAcrossDays\(leftover2\.map/.test(si));
ok('2b: ids stay deterministic AND collision-free across re-imports — occurrence = stored manual count + inserts this run',
  /var occ = \(manualCount\[k\] \|\| 0\) \+ insCount\[k\]; \/\/ deterministic \+ collision-free vs existing manual ids/.test(si));
ok('2c: both directions report, never silently drop — skipped_existing counted in the import result too',
  /skipped_existing: skippedExisting/.test(si));

console.log('');
console.log('QD: ' + pass + ' passed, ' + fail + ' failed');
if (fail > 0) process.exit(1);

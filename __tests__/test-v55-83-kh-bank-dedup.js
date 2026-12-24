// ============================================================
// v55.83-KH — Max live: reconnecting Real KTC created a SECOND identical Chase/6338 line; and "nothing
// refreshed" (newest still 6/11). Fixes: one line per bank (keep the NEWEST connection per institution,
// collect older duplicate links for one-click archive), show each account's NEWEST transaction date so
// "no new activity" is obvious, and drop archived-duplicate transactions from the list/totals.
// ============================================================
var fs = require('fs');
var path = require('path');
var failures = [];
function ok(label, cond, hint) {
  if (cond) console.log('✓ ' + label);
  else { failures.push(label + (hint ? ' — ' + hint : '')); console.log('✗ ' + label + (hint ? ' — ' + hint : '')); }
}
function rd(p) { return fs.readFileSync(path.join(__dirname, '..', p), 'utf8'); }
var bank = rd('src/components/BankTab.jsx');

ok('1: fully superseded connections are collected for cleanup',
  /var dupConns = connections\.filter\(function \(c\) \{ return supersededConnIds\[c\.id\] && connHasActive\(c\); \}\)/.test(bank));
ok('2: each duplicate link is reviewed individually and shared links offer account-level removal',
  // CHANGED ON PURPOSE 5 Dec (Max: one card per bank sign-in): fully superseded links are no longer a separate amber list; each sits
  // under its card's "Older links" with its own Delete bank link and per-account Remove buttons (cards built from thisSilo + dupConns).
  /var activeCards = cardsFor\(thisSilo\.concat\(dupConns\)\)/.test(bank) && /older\.map\(function \(o\)/.test(bank) &&
  /!isSharedLink\(o\) && deleteLinkButton\(o\)/.test(bank) && /unlinkAccountButton\(a, o\)/.test(bank) &&
  /!isSharedLink\(c\) && deleteLinkButton\(c\)/.test(bank) &&
  /unlinkAccountButton\(a, c\)/.test(bank));
ok('3: each account row shows its NEWEST transaction date (so "stuck at 6/11" reads as "no newer activity")',
  /var newestD = newestForKey\(acctKey\(a\)\);/.test(bank) &&
  // CHANGED ON PURPOSE 5 Dec (bank clean): same newest date, plainer words — "last line <date>" / "no lines yet"
  // CHANGED ON PURPOSE 23 Dec (AIV): the date stands in its own column "Last line", aligned in every bank
  /\{newestD \|\| 'no lines yet'\}<\/span>/.test(bank) && />Last line<\/span>/.test(bank));
ok('4: scopedTxns excludes transactions from ARCHIVED (duplicate) connections (no double-count in totals)',
  /const activeConnIds = \{\}; connections\.forEach\(c => \{ activeConnIds\[c\.id\] = true; \}\)/.test(bank) &&
  /if \(t\.connection_id && !activeConnIds\[t\.connection_id\]\) return false;/.test(bank));
ok('5: the per-card standalone "Archive duplicate" button was removed (declutter) — archive is now the banner',
  bank.indexOf('🗄 Archive duplicate') === -1);

console.log('');
if (failures.length === 0) { console.log('✅ All v55.83-KH bank-dedup tests passed'); process.exit(0); }
else { console.log('❌ ' + failures.length + ' FAILED:'); failures.forEach(function (f) { console.log('   - ' + f); }); process.exit(1); }

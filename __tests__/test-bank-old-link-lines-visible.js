// ═══════════════════════════════════════════════════════════════════════════
// GM 4 Dec 2026 (Max: "more data shown, not less"; "data integrity is vital"):
//  Lines that still sit on a REMOVED (archived) bank link were hidden on the Bank tab, although every
//  report (P&L, cash P&L, tax view, Bank Review) already counts them — reports read bank lines by company,
//  not by link. Live 4 Dec: 366 KTC lines (150 matched) and 130 lines of a second business sat hidden.
//  This test runs the REAL helper (lib/bank-old-link-lines.js) on plain rows, then checks the Bank tab
//  wiring. Display only: nothing is moved or written.
// ═══════════════════════════════════════════════════════════════════════════
var path = require('path'); var fs = require('fs');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var L = require(path.join(root, 'src/lib/bank-old-link-lines.js'));
var R = function (p) { return fs.readFileSync(path.join(root, p), 'utf8'); };
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 600))); }

var LIVE = 'live-link', OLD = 'old-link', OTHER = 'old-link-2';
function fp(t) { return String(t.posted_date || t.date || '').slice(0, 10) + '|' + Math.round(Number(t.amount || 0) * 100) + '|' + String(t.name || '').toLowerCase(); }
function row(id, conn, acct, extra) { return Object.assign({ id: id, connection_id: conn, account_id: acct, date: '2026-10-01', amount: 100, name: 'Line ' + id, review_status: 'unreviewed' }, extra || {}); }

var rows = [
  row('L1', LIVE, 'liveA', { amount: 50, name: 'Copy me' }),          // a live line
  row('L2', LIVE, 'liveA', { amount: 70, name: 'Twin of matched' }),
  row('O1', OLD, 'oldA', { amount: 50, name: 'Copy me' }),            // untouched copy of L1 → stays hidden
  row('O2', OLD, 'oldA', { amount: 70, name: 'Twin of matched', matched_invoice_id: 'inv-1' }), // matched, same fingerprint → SHOWN
  row('O3', OLD, 'oldA', { amount: 90, name: 'Only on the old link' }), // unique → SHOWN
  row('O4', OLD, 'oldA', { review_status: 'duplicate' }),             // marked duplicate → stays hidden
  row('O5', OLD, 'oldA', { amount: 50, name: 'Copy me', company_category: 'freight' }), // same fingerprint but categorised → SHOWN
  row('O6', OTHER, 'lonely', { amount: 33, name: 'No live account' }), // no live account to sit under → SHOWN, own account
  row('O7', OLD, 'rtmKept', { amount: 11 }),                          // other rules decide (RTM kept history)
];
var liveFp = {}; rows.forEach(function (t) { if (t.connection_id === LIVE && t.review_status !== 'duplicate') { liveFp[fp(t)] = true; } });
var before = JSON.stringify(rows);
var res = L.showOldLinkLines(rows, {
  archivedConnIds: { 'old-link': true, 'old-link-2': true },
  keepAsIs: function (t) { return t.account_id === 'rtmKept'; },
  liveFp: liveFp,
  fp: fp,
  liveAccountFor: function (t) { return t.account_id === 'oldA' ? 'liveA' : null; },
});
var byId = {}; res.rows.forEach(function (t) { byId[t.id] = t; });

console.log('\n— which old-link lines are shown —');
check('1a: every row comes back (nothing dropped by the helper)', res.rows.length === rows.length, res.rows.length);
check('1b: a unique line on a removed link is shown, tagged old link', byId.O3._oldLink === true);
check('1c: a MATCHED line is shown even when a live line has the same fingerprint', byId.O2._oldLink === true);
check('1d: a CATEGORISED line is shown even when a live line has the same fingerprint', byId.O5._oldLink === true);
check('1e: an untouched copy of a live line is not tagged (stays hidden, no double count)', !byId.O1._oldLink);
check('1f: a line already marked duplicate is not tagged (stays hidden, never counts)', !byId.O4._oldLink);
check('1g: lines on live links are untouched', !byId.L1._oldLink && !byId.L2._oldLink && byId.L1 === rows[0]);
check('1h: a line other rules decide (RTM kept history) is left exactly as it was', !byId.O7._oldLink && byId.O7 === rows[8]);
check('1i: counts — 4 shown, 2 with work, 1 copy hidden, 1 marked duplicate', res.shown === 4 && res.withWork === 2 && res.copiesHidden === 1 && res.dupHidden === 1, res);

console.log('\n— display only: no data changes —');
check('2a: shown under the matching LIVE account, old account kept on the copy', byId.O3.account_id === 'liveA' && byId.O3._oldLinkAccountId === 'oldA');
check('2b: with no live account it stays under its own account', byId.O6.account_id === 'lonely' && byId.O6._oldLink === true);
check('2c: connection, match and category are never changed', byId.O2.connection_id === OLD && byId.O2.matched_invoice_id === 'inv-1' && byId.O5.company_category === 'freight');
check('2d: the input rows are not modified (a copy is tagged)', JSON.stringify(rows) === before);
check('2e: the helper never touches the database (no db / supabase in it)', !/supabase|\.from\(|\.update\(|\.upsert\(/.test(R('src/lib/bank-old-link-lines.js')));
check('2f: "work" means the same as the cleanup engine (matched_at / linked / transfer / review)',
  L.lineHasWork({ matched_at: 'x' }) && L.lineHasWork({ linked_id: 'x' }) && L.lineHasWork({ transfer_group_id: 'g' }) && L.lineHasWork({ review_status: 'reviewed' }) && L.lineHasWork({ wave_account_id: 'w' }) && !L.lineHasWork({ review_status: 'unreviewed' }));

console.log('\n— Bank tab wiring —');
var bank = R('src/components/BankTab.jsx');
check('3a: the Bank tab keeps the removed links (only to show their lines)', /setArchivedConns\(\(conns \|\| \[\]\)\.filter\(c => c\.status === 'archived'\)\)/.test(bank) && /setConnections\(\(conns \|\| \[\]\)\.filter\(c => c\.status !== 'archived'\)\)/.test(bank));
check('3b: the list runs through the helper before the KL reconciliation', /const bankRows = oldLinkView\.rows;/.test(bank) && /const reconciledTxns = bankRows\.map\(t => \{/.test(bank));
check('3c: only tagged lines get past the removed-link check (copies stay out)', /if \(!t\._oldLink\) \{[^}]*\n\s*if \(t\.connection_id && !activeConnIds\[t\.connection_id\]\) return false;/.test(bank));
check('3d: an "On an old link" filter button with a count', /view === 'oldlink'/.test(bank) && /On an old link \(\{oldLinkInScope\}\)/.test(bank));
check('3e: each line shows an OLD LINK tag', /\{t\._oldLink && <span[^>]*>OLD LINK<\/span>\}/.test(bank));
check('3f: the account card shows how many of its lines are on an old link', /var oldCnt = reconciledTxns\.filter/.test(bank) && /\{oldCnt\} on an old link/.test(bank));
check('3g: a note says how many, that the reports already count them, and that nothing moved', /already count in the P&amp;L, cash P&amp;L, tax view and Bank Review\. Nothing has been moved\./.test(bank));
check('3h: the Bank tab does not move or write old-link lines', !/from\('bank_transactions'\)\.update/.test(bank));

console.log('\n' + (failN === 0 ? '✅ ' : '❌ ') + pass + ' passed, ' + failN + ' failed — old-link lines visible');
process.exit(failN === 0 ? 0 : 1);

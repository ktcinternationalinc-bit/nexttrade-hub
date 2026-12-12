// RTM Tax pack filled from KTC's Wave (Max 8 Dec 2026: "can you use wave statement for the rtm needs that you need" → "Yes, build it").
// Every send from KTC to an RTM account becomes an RTM money-in line (Professional Fee Payment) ONLY where the Hub has no RTM bank line
// for it. RUNS the real pure helper on SYNTHETIC data (the repo is public); static checks for the route wiring.
var path = require('path'); var fs = require('fs');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 600))); }
function read(f) { return fs.readFileSync(path.join(root, f), 'utf8'); }
console.log('RTM filled from KTC Wave');
var L = require(path.join(root, 'src/lib/tax-pack-reports.js'));

// which RTM account a description points at
check('known RTM last-4 after "CHK ..."', L.rtmMaskOf('Online Transfer to CHK ...9909 transaction#: 11111111111 01/24') === '9909');
check('known RTM last-4 after xxxx / XXXXX / *', L.rtmMaskOf('ONLINE TRANSFER TO XXXXX1654') === '1654' && L.rtmMaskOf('ONLINE TRANSFER TO *0233') === '0233' && L.rtmMaskOf('ONLINE TRANSFER TO xxxxxxxxxxxx3637') === '3637');
check('a KTC account (4221) is not RTM', L.rtmMaskOf('ONLINE TRANSFER TO xxxxxxxxxxxx4221') === null);
check('named RTM CAPITAL with its own last-4', L.rtmMaskOf('ONLINE TRANSFER TO RTM CAPITAL GROUP INC. BUSINESS CHECKING XXXXXX5422 REF #X') === '5422');
check('named RTM CAPITAL wire with no account = wire', L.rtmMaskOf('ONLINE DOMESTIC WIRE TRANSFER VIA: SOME BANK/000000000 A/C: RTM CAPITAL GROUP INC TOWN') === 'wire');
check('numbers that are not masked account numbers are ignored', L.rtmMaskOf('CHECK 9909 PAID') === null && L.rtmMaskOf('transaction#: 23491009115') === null);

function w(id, day, desc, credit, type, debit) { return { wave_transaction_id: id, source_row: Number(String(id).replace(/\D/g, '')) || 1, posted_date: day, description: desc, account_type: type || 'Cash and Bank', account_name: 'KTC CHECKING (111)', credit_minor: credit || 0, debit_minor: debit || 0, other_accounts: 'Professional Fees' }; }
var wave = [
  w('t1', '2024-11-05', 'Online Transfer to CHK ...9909 transaction#: 1', 2500000),            // 9909 before the Hub starts → in
  w('t2', '2025-02-10', 'Online Transfer to CHK ...9909 transaction#: 2', 4000000),            // 9909 after the Hub starts → Hub has it → out
  w('t3', '2025-03-01', 'Online Transfer to CHK ...3637 transaction#: 3', 5000000),            // 3637 not linked → in
  w('t3', '2025-03-01', 'Online Transfer to CHK ...3637 transaction#: 3', 0, 'Operating Expense', 5000000), // the category side of the same transaction → not twice
  w('t4', '2025-03-02', 'ONLINE TRANSFER FROM XXXXX1654', 0, 'Cash and Bank', 7500000),       // RTM → KTC (money IN to KTC) → not a send
  w('t5', '2025-03-03', 'ONLINE TRANSFER TO xxxxxxxxxxxx4221', 2000000),                        // KTC to KTC → out
  w('t6', '2025-01-10', 'Online Transfer to CHK ...9909 transaction#: 6', 1000000),            // before the Hub starts, but the Hub has the same line 2 days later → out
  w('t7', '2025-04-01', 'ONLINE DOMESTIC WIRE TRANSFER VIA: SOME BANK/1 A/C: RTM CAPITAL GROUP INC', 6000000), // RTM, account not named → in
  w('t8', '2025-04-02', 'AMAZON MKTPLACE', 1500),                                                // not a transfer → out
  w('t9', '2025-04-03', 'Online Transfer to CHK ...0233', 900, 'Credit Card'),                   // not a KTC bank account → out
];
var first = { '9909': '2025-01-11', '1654': '2024-12-14' };
var hubRows = [{ id: 'h1', account_id: 'acc9909', direction: 'in', amount_abs: 10000, date: '2025-01-12', posted_date: '2025-01-12' }];
var out = L.rtmLinesFromKtcWave(wave, first, hubRows, { acc9909: '9909' });
var ids = out.map(function (l) { return l.wave_transaction_id; }).join(',');
check('exactly the sends the Hub does not have: 9909 before the Hub, 3637, the RTM wire', ids === 't1,t3,t7', ids);
check('each is RTM money in, Professional Fee Payment, amount in dollars', out.every(function (l) { return l.direction === 'in' && l.company_category === 'professional_fee_payment' && l.source === 'ktc_wave_to_rtm' && l.pending === false; }) && out[0].amount_abs === 25000 && out[1].amount_abs === 50000);
check('lines sit on their own RTM account ids (never a Hub account)', out.map(function (l) { return l.account_id; }).join(',') === 'ktcwave:9909,ktcwave:3637,ktcwave:wire');
check('the line keeps what KTC booked it as', out[0].ktc_booked_as === 'Professional Fees' && /^From KTC: /.test(out[0].name));
check('no Hub coverage at all → every RTM send counts', L.rtmLinesFromKtcWave(wave, {}, [], {}).length === 5);
check('empty input → nothing', L.rtmLinesFromKtcWave(null, null, null, null).length === 0);
check('account labels say where the line comes from', /from KTC’s Wave/.test(L.ktcWaveAccountLabel('3637')) && /••3637/.test(L.ktcWaveAccountLabel('3637')) && /not named/.test(L.ktcWaveAccountLabel('wire')));

// it lands in the RTM P&L as Professional Fee income and in the ledger with its own source
var cats = [{ key: 'professional_fee_payment', label: 'Professional Fee Payment', kind: 'income' }];
var pb = L.pnlFromBank(out, cats);
check('P&L: Professional Fee Payment = the three sends', pb.rows.length === 1 && pb.rows[0].account === 'Professional Fee Payment' && pb.rows[0].amount_minor === 2500000 + 5000000 + 6000000, pb);
var gl = L.glFromBank(out, cats, { 'ktcwave:3637': 'RTM ••3637 — from KTC’s Wave' });
check('ledger rows carry the KTC Wave source and the account label', gl.every(function (r) { return r.source === 'ktc_wave_to_rtm'; }) && gl[1].bank === 'RTM ••3637 — from KTC’s Wave' && gl[1].credit_minor === 5000000);
check('Hub bank lines keep their source', L.glFromBank([{ direction: 'in', amount_abs: 1, account_id: 'a', company_category: 'x' }], [], {})[0].source === 'hub_bank');
check('the source has a name', /KTC’s Wave/.test(L.SOURCES.ktc_wave_to_rtm));

// readiness says what was filled and what is still missing
var r = L.readiness({ company: 'rtm', year: '2025', year_from: '2024-11-01', year_to: '2025-10-31', today: '2026-12-08', segments: [], monthCounts: {}, reconciledMonths: [], payrollMonths: {}, ktcFill: { count: 3, amount_minor: 13500000, accounts: ['••9909', '••3637', 'wire'] } });
check('readiness: the filled sends are listed (ok)', r.items.some(function (x) { return x.level === 'ok' && /3 sends from KTC to RTM \(135000\.00\)/.test(x.text); }));
check('readiness: sender-side records keep RTM spending and bank statement coverage open', r.items.some(function (x) { return x.level === 'check' && /RTM receipts and spending to monthly statements for every bank and card account/.test(x.text) && /only the sender side/.test(x.text); }));
check('readiness: KTC is not given RTM’s notes', !L.readiness({ company: 'ktc', year: '2025', today: '2026-12-08', segments: [], monthCounts: {}, reconciledMonths: [], payrollMonths: {} }).items.some(function (x) { return /sends from KTC to RTM/.test(x.text); }));

// wiring (static)
var route = read('src/app/api/accounting/tax-pack/route.js');
var lb = route.substring(route.indexOf('async function loadBank'), route.indexOf('function fillNote'));
check('route: only RTM is filled, from KTC’s Wave, with the Hub coverage', /if \(company === 'rtm'\)/.test(lb) && /rtmHubCoverage\(db\)/.test(lb) && /waveLines\(db, from, to\)/.test(lb) && /rtmLinesFromKtcWave\(wl\.rows, cov\.firstByMask, lr\.rows, cov\.maskById\)/.test(lb));
check('route: an unreadable or cut-off KTC Wave stops the report (never a silent gap)', /if \(wl\.error\) \{ return readError/.test(lb) && /if \(!wl\.complete\) \{ return \{ fail:/.test(lb));
check('route: P&L and ledger say the sends were added; readiness gets the count', (route.match(/fillNote\(out, x\.fill\)/g) || []).length === 2 && /input\.ktcFill = x\.fill/.test(route));
check('route: the new helpers are imported', /rtmLinesFromKtcWave, ktcWaveAccountLabel,\s*\} from '\.\.\/\.\.\/\.\.\/\.\.\/lib\/tax-pack-reports'/.test(route) && /feedStatus, rtmHubCoverage,\s*\} from '\.\.\/\.\.\/\.\.\/\.\.\/lib\/tax-pack-server'/.test(route));
var server = read('src/lib/tax-pack-server.js');
var cov = server.substring(server.indexOf('export async function rtmHubCoverage'), server.indexOf('// Daily-feed status'));
check('coverage read is read-only and RTM only', cov.length > 100 && !/\.(insert|update|upsert|delete)\(/.test(cov) && /eq\('wave_business_id', RTM_COMPANY_ID\)/.test(cov));
// CHANGED ON PURPOSE (accounting portal shell, 12 Dec 2026): /tax-pack is now a thin page that mounts the portal in
// src/components/accounting-portal/, so "the page" here is the page plus the portal shell files (__tests__/helpers/accounting-portal-source.js).
var page = require('./helpers/accounting-portal-source').portalSource(root);
check('page: the ledger names the source "KTC Wave"', /r\.source === 'ktc_wave_to_rtm' \? 'KTC Wave'/.test(page) && /ktc_wave_to_rtm: '#b45309'/.test(page));

console.log('\n' + pass + ' passed, ' + failN + ' failed');
if (failN) { process.exit(1); }

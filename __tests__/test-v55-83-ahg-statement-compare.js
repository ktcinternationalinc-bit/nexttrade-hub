// v55.83-AHG — the statement ↔ Hub comparison (Max 13 Dec 2026: "it needs to compare the hub with the statement and show possible
// concerns and differences to look at and to show what is right"). Made-up figures only (the repo is public).
var fs = require('fs');
var path = require('path');
require('../node_modules/sucrase/register');
var ROOT = path.join(__dirname, '..');
var pass = 0, failN = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { failN++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 900) : '')); } }
function read(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }
var C = require('../src/lib/statement-compare.js');

console.log('1. the rule');
var period = { from: '2026-01-31', to: '2026-02-27' };
function pdf(lines, opening, closing) { return { opening: opening, closing: closing, lines: lines, checked: true, unread: 0 }; }
var P = [
  { date: '2026-02-02', amount: 500000, text: 'DEPOSIT' },
  { date: '2026-02-03', amount: -120000, text: 'WIRE OUT' },
  { date: '2026-02-10', amount: -50000, text: 'CHECK 101' },
  { date: '2026-02-12', amount: 323029, text: 'DEPOSIT' },
  { date: '2026-02-20', amount: -300000, text: 'ACH' },
  { date: '2026-02-25', amount: -98765, text: 'CARD' },
  { date: '2026-01-31', amount: 200000, text: 'TRANSFER IN' },
  { date: '2026-02-15', amount: -45000, text: 'FEE' }
];
var H = [
  { id: 'a', date: '2026-02-01', amount: 500000, text: 'Deposit', source: 'wave', category: 'Sales' },        // match (1 day)
  { id: 'b', date: '2026-02-03', amount: -120000, text: 'Wire', source: 'wave' },                            // match
  { id: 'c', date: '2026-02-17', amount: -50000, text: 'Check 101', source: 'wave' },                        // same amount 7 days apart
  { id: 'd', date: '2026-02-20', amount: -200000, text: 'ACH part 1', source: 'wave' },                      // split 1
  { id: 'e', date: '2026-02-20', amount: -100000, text: 'ACH part 2', source: 'wave' },                      // split 2
  { id: 'f', date: '2026-02-25', amount: -98000, text: 'Card', source: 'wave' },                             // amount off (7.65)
  { id: 'g', date: '2026-01-30', amount: 200000, text: 'Transfer', source: 'wave' },                         // matched, dated in January
  { id: 'h', date: '2026-02-09', amount: -77700, text: 'Not on the bank', source: 'wave' },                  // extra
  { id: 'i', date: '2026-03-20', amount: -11100, text: 'Far away', source: 'wave' }                          // outside ±10 days: ignored
];
var r = C.compareStatement({ kind: 'bank', period: period, pdf: pdf(P, 7289610, 7289610 + 500000 - 120000 - 50000 + 323029 - 300000 - 98765 + 200000 - 45000), hub: H, saved: { prior_closing: 7289610, prior_to: '2026-01-30' } });
var byType = {}; r.rows.forEach(function (x) { (byType[x.type] = byType[x.type] || []).push(x); });
check('exact matches: same amount within 3 days, one to one', (byType.match || []).length === 2 && byType.match.every(function (x) { return x.hub.length === 1 && x.pdf.length === 1; }), byType.match);
check('same amount 7 days apart → close (date_off), not a match', (byType.date_off || []).length === 1 && byType.date_off[0].hub[0].id === 'c');
check('one statement line = 2 Hub lines on the same day → split, the total agrees (effect 0)', (byType.split || []).length === 1 && byType.split[0].hub.length === 2 && byType.split[0].effect === 0);
check('same day, 7.65 different → amount_off with the exact effect', (byType.amount_off || []).length === 1 && byType.amount_off[0].effect === -765);
check('matched but the Hub dates it 30 Jan → "outside" (counts in another month), effect = the statement amount', (byType.outside || []).length === 1 && byType.outside[0].effect === 200000);
check('on the statement only: the 3,230.29 deposit and the fee → missing', (byType.missing || []).map(function (x) { return x.amount; }).sort().join(',') === [-45000, 323029].sort().join(','));
check('in the Hub only (on the statement days) → extra; a line 3 weeks later is ignored', (byType.extra || []).length === 1 && byType.extra[0].hub[0].id === 'h');
var explained = r.rows.reduce(function (s, x) { return s + x.effect; }, 0);
check('the rows explain the WHOLE difference (sum of effects = statement net − Hub net)', explained === r.difference && r.difference === r.statement.net - r.hub.net, { explained: explained, diff: r.difference });
check('status differs; headline names the counts and the difference', r.status === 'differs' && /To look at: 2 on the statement but not in the Hub; 1 in the Hub but not on the statement; 4 close but different/.test(C.compareHeadline(r)), C.compareHeadline(r));
check('concerns: differences first (largest money first), then checks, then info', r.concerns[0].level === 'gap' && r.concerns[0].amount === 323029 && r.concerns[r.concerns.length - 1].level === 'info');
check('the missing deposit is said in plain words with date, kind and amount', r.concerns.some(function (c) { return c.text === 'On the statement, not in the Hub: 2026-02-12, money in 3,230.29 (DEPOSIT).'; }), r.concerns.map(function (c) { return c.text; }));
check('Hub totals count only the statement days (the 30 Jan line and the 20 Mar line are not in them)', r.hub.count === 7 && r.hub.money_in === 500000 && r.hub.money_out === 120000 + 50000 + 200000 + 100000 + 98000 + 77700);

var ok = C.compareStatement({ kind: 'bank', period: period, pdf: pdf([{ date: '2026-02-02', amount: 1000, text: 'x' }, { date: '2026-02-05', amount: -400, text: 'y' }], 10000, 10600),
  hub: [{ id: 'p', date: '2026-02-02', amount: 1000 }, { id: 'q', date: '2026-02-06', amount: -400 }], saved: { prior_closing: 10000 } });
check('everything matches → agrees, difference 0, nothing to look at', ok.status === 'agrees' && ok.difference === 0 && ok.concerns.length === 0 && /^Agrees: all 2 statement lines match/.test(C.compareHeadline(ok)));
var chain = C.compareStatement({ kind: 'bank', period: period, pdf: pdf([{ date: '2026-02-02', amount: 1000 }], 10000, 11000), hub: [{ id: 'p', date: '2026-02-02', amount: 1000 }], saved: { prior_closing: 9000, prior_to: '2026-01-30' } });
check('opening ≠ previous closing → a difference to look at (a statement may be missing)', chain.status === 'differs' && /not the previous statement’s closing \(90\.00, ending 2026-01-30\): difference 10\.00/.test(chain.concerns[0].text), chain.concerns);
var short = C.compareStatement({ kind: 'bank', period: period, pdf: { opening: 10000, closing: 20000, lines: [{ date: '2026-02-02', amount: 1000 }], checked: false, unread: 2 }, hub: [{ id: 'p', date: '2026-02-02', amount: 1000 }] });
check('PDF lines that do not add up / unread lines → said first, with the amount not read', short.status === 'differs' && short.concerns.some(function (c) { return /2 lines on the PDF could not be read/.test(c.text); }) && short.concerns.some(function (c) { return /90\.00 of lines were not read/.test(c.text); }));
var none = C.compareStatement({ kind: 'bank', period: period, pdf: { lines: [] }, hub: [{ id: 'p', date: '2026-02-02', amount: 1000 }] });
check('nothing read from the PDF → unreadable, never "agrees"', none.status === 'unreadable' && /Nothing was compared/.test(C.compareHeadline(none)));
var card = C.compareStatement({ kind: 'card', period: period, pdf: pdf([{ date: '2026-02-02', amount: -5000, text: 'SHOP' }, { date: '2026-02-09', amount: 20000, text: 'PAYMENT' }], 30000, 15000),
  hub: [{ id: 'p', date: '2026-02-02', amount: -5000 }, { id: 'q', date: '2026-02-09', amount: 20000 }] });
check('a card: charges and payments in card words; closing = opening + charges − payments', card.status === 'agrees' && card.hub.closing === 15000 && C.lineKind(-5000, true) === 'charge' && C.lineKind(20000, true) === 'payment or credit');
var cross = C.compareStatement({ kind: 'bank', period: period, pdf: pdf([{ date: '2026-02-02', amount: 1000 }, { date: '2026-02-20', amount: -400 }], 0, 600),
  hub: [{ id: 'p', date: '2026-02-02', amount: 1000, source: 'wave' }, { id: 'q', date: '2026-02-20', amount: -400, source: 'wave' }], cross: [{ id: 'f1', date: '2026-02-21', amount: -400 }], cross_from: '2026-02-15' });
check('cross-check with the bank feed only from the day the feed starts', cross.rows.filter(function (x) { return x.date === '2026-02-02'; })[0].cross === undefined && cross.rows.filter(function (x) { return x.date === '2026-02-20'; })[0].cross === 'also in the bank feed');
var sheets = C.compareSheets(r, 'KTC ••6338');
check('Excel: Summary, To look at, Lines (a split shows each Hub line on its own row)', sheets.Summary[0][0] === 'KTC ••6338' && sheets['To look at'].length === r.concerns.length + 1 && sheets.Lines.length === 1 + r.rows.reduce(function (s, x) { return s + Math.max(x.pdf.length, x.hub.length, 1); }, 0));
var many = [];
for (var i = 0; i < 400; i++) { many.push({ date: '2026-02-' + ('0' + (1 + (i % 27))).slice(-2), amount: -(1000 + i), text: 'L' + i }); }
var t0 = Date.now(); var big = C.compareStatement({ kind: 'bank', period: period, pdf: pdf(many, 0, -many.reduce(function (s, l) { return s - l.amount; }, 0)), hub: many.map(function (l, i) { return { id: 'h' + i, date: l.date, amount: l.amount }; }) });
check('400 lines compare quickly and all match', big.status === 'agrees' && Date.now() - t0 < 3000, Date.now() - t0);

console.log('3. which Hub lines (the server uses these)');
var names = [
  { account_name: 'PLAT TEST CHECKING (338)', account_type: 'Cash and Bank' }, { account_name: 'BUSINESS TEST ...8907', account_type: 'Cash and Bank' },
  { account_name: 'BUSINESS TEST (907)', account_type: 'Cash and Bank' }, { account_name: 'Fixture Money Market (952)', account_type: 'Cash and Bank' },
  { account_name: 'Money Fixture Market (952)', account_type: 'Cash and Bank' }, { account_name: 'Fixture Card (0030)', account_type: 'Credit Card' },
  { account_name: 'Sales', account_type: 'Income' }, { account_name: 'Cash on Hand', account_type: 'Cash and Bank' }
];
check('last 3 digits in brackets → that account', C.waveAccountsFor(names, '6338', 'bank', ['8907', '5952']).names.join() === 'PLAT TEST CHECKING (338)');
check('a rename (…8907 and (907), same words) is one account', C.waveAccountsFor(names, '8907', 'bank', ['6338']).names.join('|') === 'BUSINESS TEST (907)|BUSINESS TEST ...8907');
check('words in another order (Wave renamed it) are the same account', C.waveAccountsFor(names, '5952', 'bank', []).names.length === 2);
check('another Hub account ending in the same digits → ambiguous, nothing guessed', C.waveAccountsFor(names, '6338', 'bank', ['1338']).why === 'ambiguous');
check('different words with the same digits → ambiguous', C.waveAccountsFor(names.concat([{ account_name: 'Other Savings (338)', account_type: 'Cash and Bank' }]), '6338', 'bank', []).why === 'ambiguous');
check('a card only matches a Wave credit card; no match → none', C.waveAccountsFor(names, '0030', 'card', []).names.join() === 'Fixture Card (0030)' && C.waveAccountsFor(names, '0030', 'bank', []).why === 'none' && C.waveAccountsFor(names, '4444', 'bank', []).why === 'none');
var wl = C.waveLineOf({ month_start: '2026-02-01', source_row: 7, posted_date: '2026-02-10', wave_posted_date: '2026-02-08', debit_minor: 0, credit_minor: 12345, description: 'Fixture wire', vendor: 'Fixture Vendor', other_accounts: 'Freight', wave_transaction_id: 'wt9' });
check('a Wave bank line: credit = money out (−), its id, its category, its Wave date', wl.id === 'w:2026-02-01:7' && wl.amount === -12345 && wl.category === 'Freight' && wl.text === 'Fixture Vendor · Fixture wire' && wl.ref.wave_date === '2026-02-08' && wl.source === 'wave');
var fl = C.feedLineOf({ id: 'x', date: '2026-02-10', posted_date: '2026-02-11', amount_abs: 12.5, direction: 'out', merchant_name: 'Fixture Shop', company_category: 'Supplies' });
check('a bank feed line: posted date, signed cents, category', fl.date === '2026-02-11' && fl.amount === -1250 && fl.category === 'Supplies' && fl.source === 'feed');
check('KTC: Wave record up to 31 Oct 2026, the bank feed after; a month across the change is split; other companies: the feed', JSON.stringify(C.sourceDays('ktc', '2026-10-20', '2026-11-15', '2026-10-31')) === JSON.stringify({ wave: { from: '2026-10-20', to: '2026-10-31' }, feed: { from: '2026-11-01', to: '2026-11-15' } }) && C.sourceDays('ktc', '2026-01-21', '2026-03-09', '2026-10-31').feed === null && C.sourceDays('nextrade', '2026-01-21', '2026-03-09', '2026-10-31').wave === null && C.sourceDays('ktc', '2026-11-21', '2026-12-09', '2026-10-31').wave === null);

console.log('4. the Hub balance before the statement');
var ho = C.compareStatement({ kind: 'bank', period: period, pdf: pdf([{ date: '2026-02-02', amount: 1000 }], 7289610, 7290610), hub: [{ id: 'p', date: '2026-02-02', amount: 1000, source: 'wave' }], saved: { hub_opening: 7121430, hub_opening_words: 'the Wave record up to 2026-01-30' } });
check('the Hub’s own opening differs from the statement’s opening → a difference to look at, with both figures', ho.status === 'differs' && ho.hub.opening === 7121430 && ho.hub.closing === 7122430 && /Before this statement the Hub has 71,214\.30 on this account \(the Wave record up to 2026-01-30\), but the statement opens at 72,896\.10: difference 1,681\.80/.test(ho.concerns[0].text), ho.concerns);
var ho2 = C.compareStatement({ kind: 'bank', period: period, pdf: pdf([{ date: '2026-02-02', amount: 1000 }], 5000, 6000), hub: [{ id: 'p', date: '2026-02-02', amount: 1000 }], saved: { hub_opening: 5000 } });
check('same opening, same lines → agrees, Hub closing = Hub opening + its lines', ho2.status === 'agrees' && ho2.hub.closing === 6000);
var cr2 = C.compareStatement({ kind: 'bank', period: period, pdf: pdf([{ date: '2026-02-20', amount: -400 }], 1000, 600), hub: [{ id: 'q', date: '2026-02-20', amount: -400, source: 'wave' }], cross: [], cross_from: '2026-02-01' });
check('the bank feed has started but holds no such line → "not in the bank feed"', cr2.rows[0].cross === 'not in the bank feed');

console.log('5. the source words');
var src = read('src/lib/statement-compare.js');
check('pure: no fetch, no database, no saving', !/fetch\(|supabase|\.from\(|rpc\(/.test(src));
check('words never leave the browser: the PDF words are not part of any server call in the screen', !/compare_lines'[^)]*read/.test(read('src/components/BankStatementsPortal.jsx')));

console.log('\n' + pass + ' passed, ' + failN + ' failed');
if (failN) { process.exit(1); }

// v55.83-AHR — Max 13 Dec 2026: "it should be consistent. I want the KTC transactions to be consistent with what's there" · "The partially
// categorized should still show up under uncategorized. So money doesn't get lost" · "whatever is on the KTC transactions, whatever's been
// matched as priority 1 ... If it's not there, then you use whatever's on the hub, on the Wave hub" · "Everything explainable" · and on
// Customers & balances: "it doesn't say anything about a credit or anything like that. It just says it's been paid".
// ONE answer to "where did this deposit's money go" (invoices + bills + credits held + parked + not placed), on KTC transactions, the Tax
// portal (which follows KTC transactions on every read) and Customers & balances (Credit we hold + Use credit). Made-up data only.
var fs = require('fs');
var path = require('path');
var ROOT = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co'; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'placeholder-anon-key';
require('../node_modules/sucrase/register');
var React = require('react'); global.React = React; var RS = require('react-dom/server');
var pass = 0, failN = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { failN++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 900) : '')); } }
function read(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }
var P = require('../src/lib/bank-line-placed.js');
var H = require('../src/lib/hub-follow.js');
var IE = require('../src/lib/portal-income-expenses.js');
var C = require('../src/lib/customers-overview.js');
var B = require('../src/lib/business-of.js');
var US = B.US_WAVE_BUSINESS_ID;

console.log('1. one count per bank line (KTC transactions)');
var dep = { amount: 1000, applied: 1000, parked: 0, credit_held: 400, classification: 'customer_payment', matched: true, credit_for: 'FIXTURE CO' };
var s1 = P.placedState(dep);
check('a deposit paying a $600 invoice with $400 kept as credit is FULLY placed — the credit counts as placed money', s1.state === 'full' && s1.left === 0 && s1.credit === 400 && s1.placed === 1000, s1);
check('… and is not listed under Uncategorized (the credit is placed; it shows as 💳 on its line)', P.needsPlacing(dep) === false && P.unplacedAmount(dep) === 0);
check('… in words: $600 on invoices · $400 credit held for FIXTURE CO', P.placedWords(dep) === '$600.00 on invoices · $400.00 credit held for FIXTURE CO', P.placedWords(dep));
var part = { amount: 1000, applied: 600, parked: 0, credit_held: 0, classification: 'customer_payment', matched: true };
check('a deposit only partly on invoices IS listed under Uncategorized, with the $400 not placed', P.needsPlacing(part) === true && P.unplacedAmount(part) === 400 && /\$400\.00 not placed/.test(P.placedWords(part)), P.placedWords(part));
var parked = { amount: 1000, applied: 1000, parked: 250, credit_held: 0, classification: 'customer_payment', matched: true };
check('money parked as uncategorized is listed under Uncategorized with its amount (placed, but still needs a home)', P.needsPlacing(parked) === true && P.unplacedAmount(parked) === 250 && /\$250\.00 parked as uncategorized/.test(P.placedWords(parked)));
var over = { amount: 1000, applied: 1100, parked: 0, credit_held: 100, classification: 'customer_payment', matched: true };
check('more payments and credits than the money is said plainly: over by $100', P.placedState(over).state === 'over' && P.placedState(over).over === 100 && /over by \$100\.00/.test(P.placedWords(over)));
check('a line with no category at all is listed with its whole amount; a transfer never is', P.needsPlacing({ amount: 50 }) === true && P.unplacedAmount({ amount: 50 }) === 50 && P.needsPlacing({ amount: 50, transfer: true }) === false);
check('a pending line keeps the old rule (not listed once it has a category)', P.needsPlacing({ amount: 50, applied: 0, classification: 'customer_payment', pending: true }) === false);

console.log('2. the Tax portal follows KTC transactions (hub-follow)');
function bank(m, row, amt, o) { return Object.assign({ month_start: m, source_row: row, posted_date: '2026-06-18', account_name: 'Fixture Checking', account_group: 'Asset', account_type: 'Cash and Bank', debit_minor: amt, credit_minor: 0, wave_transaction_id: 'T1', description: 'FIXTURE DEPOSIT', invoice_number: null }, o || {}); }
function side(m, row, amt, acct, o) { return Object.assign({ month_start: m, source_row: row, posted_date: '2026-06-18', account_name: acct, account_group: 'Income', account_type: 'Income', debit_minor: 0, credit_minor: amt, wave_transaction_id: 'T1', description: 'FIXTURE DEPOSIT', invoice_number: null }, o || {}); }
var TXN = [bank('2026-06-01', 1, 100000), side('2026-06-01', 2, 100000, 'Uncategorized Income')];
var place = H.hubPlacement({ id: 'h1', amount_abs: 1000 }, [{ amount: 600, invoice: { number: 'FIXTURE 101', in_wave: false, party: 'FIXTURE CO' } }], [{ amount: 400, party: 'FIXTURE CO' }], []);
var plan = H.planFollow(TXN, place);
check('a $1,000 deposit = $600 invoice (Hub only) + $400 credit → Sales (invoiced in the Hub) $600 + Customer credits held $400, nothing left over', plan && plan.pieces.length === 2 && plan.pieces[0].target === 'sales_hub' && plan.pieces[0].minor === 60000 && plan.pieces[1].target === 'credit' && plan.pieces[1].minor === 40000 && plan.rest_minor === 0, plan);
var planAr = H.planFollow(TXN, H.hubPlacement({ id: 'h1', amount_abs: 1000 }, [{ amount: 1000, invoice: { number: 'FIXTURE 102', in_wave: true } }], [], []));
check('an invoice Wave already has → Accounts Receivable (the 9 Dec rule: Wave counted the sale already)', planAr && planAr.pieces.length === 1 && planAr.pieces[0].target === 'ar' && planAr.pieces[0].minor === 100000, planAr);
var TXN2 = [bank('2026-06-01', 1, 100000), side('2026-06-01', 2, 100000, 'Customer payments not matched to a Hub invoice')];
var planRest = H.planFollow(TXN2, H.hubPlacement({ id: 'h1', amount_abs: 1000 }, [{ amount: 700, invoice: { number: 'FIXTURE 103', in_wave: false } }], [], []));
check('part not placed in the Hub stays where the tax record has it ("not matched": $300)', planRest && planRest.pieces.length === 1 && planRest.pieces[0].minor === 70000 && planRest.rest_minor === 30000, planRest);
var TXN3 = [bank('2026-06-01', 1, 100000), side('2026-06-01', 2, 100000, 'Sales (invoiced in the Hub)')];
var planBack = H.planFollow(TXN3, H.hubPlacement({ id: 'h1', amount_abs: 1000 }, [{ amount: 700, invoice: { number: 'FIXTURE 104', in_wave: false } }], [], []));
check('an invoice UNMATCHED in KTC transactions: the money the Hub no longer has on an invoice goes back to "not matched"', planBack && planBack.rest_minor === 0 && planBack.pieces.some(function (p) { return p.target === 'parked' && p.minor === 30000; }), planBack);
check('parked money → Customer payments not matched to a Hub invoice', (function () { var p = H.planFollow(TXN, H.hubPlacement({ id: 'h1', amount_abs: 1000 }, [], [], [1000])); return p && p.pieces.length === 1 && p.pieces[0].target === 'parked'; })());
check('nothing in the Hub for the deposit → the tax record stays as saved (Max: "If it\'s not there ... whatever\'s on the Wave hub")', H.planFollow(TXN, H.hubPlacement({ id: 'h1', amount_abs: 1000 }, [], [], [])) === null);
check('already where the Hub says (all on one Hub-only invoice, saved under Sales (invoiced in the Hub)) → no change', H.planFollow(TXN3, H.hubPlacement({ id: 'h1', amount_abs: 1000 }, [{ amount: 1000, invoice: { in_wave: false } }], [], [])) === null);
var planOver = H.planFollow(TXN, H.hubPlacement({ id: 'h1', amount_abs: 1000 }, [{ amount: 900, invoice: {} }], [{ amount: 200 }], []));
check('more payments and credits than the deposit → NOT split, flagged "over" (to be fixed, never a number that does not add up)', planOver && planOver.skip === 'over' && planOver.over_minor === 10000, planOver);
check('a Wave invoice payment (invoice number on the line) is Wave\'s own — never followed', H.planFollow([bank('2026-06-01', 1, 100000), side('2026-06-01', 2, 100000, 'Uncategorized Income', { invoice_number: '77' })], place) === null);
check('another account (e.g. a real sales account) or a split deposit is never followed', H.planFollow([bank('2026-06-01', 1, 100000), side('2026-06-01', 2, 100000, 'Sales')], place) === null && H.planFollow([bank('2026-06-01', 1, 100000), side('2026-06-01', 2, 50000, 'Uncategorized Income'), side('2026-06-01', 3, 50000, 'Uncategorized Income')], place) === null);
check('amounts that differ between the tax record and the Hub line → no change', H.planFollow(TXN, H.hubPlacement({ id: 'h1', amount_abs: 999 }, [{ amount: 999, invoice: {} }], [], [])) === null);
check('voided invoice payments do not count', H.hubPlacement({ id: 'h1', amount_abs: 10 }, [{ amount: 10, voided: true, invoice: {} }, { amount: 5, sync_status: 'voided', invoice: {} }], [], []).invoices.length === 0);

console.log('3. totals and lines after the follow add up to the same money');
var TOT = [
  { account_key: '["income","uncategorized income"]', account_name: 'Uncategorized Income', account_group: 'Income', account_type: 'Uncategorized Income', kind: 'income', debit_minor: 0, credit_minor: 250000, lines: 3 },
  { account_key: '["other","fixture checking"]', account_name: 'Fixture Checking', account_group: 'Asset', account_type: 'Cash and Bank', kind: 'other', debit_minor: 250000, credit_minor: 0, lines: 3 }
];
var T2 = H.applyFollowToTotals(TOT, [plan]);
function acct(rows, name) { var f = null; rows.forEach(function (r) { if (r.account_name === name) { f = r; } }); return f; }
var sum1 = 0, sum2 = 0; TOT.forEach(function (r) { sum1 += r.credit_minor - r.debit_minor; }); T2.forEach(function (r) { sum2 += r.credit_minor - r.debit_minor; });
check('Uncategorized Income goes down by the deposit; Sales (invoiced in the Hub) +$600 and Customer credits held +$400 appear', acct(T2, 'Uncategorized Income').credit_minor === 150000 && acct(T2, 'Uncategorized Income').lines === 2 && acct(T2, 'Sales (invoiced in the Hub)').credit_minor === 60000 && acct(T2, 'Customer credits held (extra paid, not yet on an invoice)').credit_minor === 40000, T2);
check('the books still balance (nothing made or lost)', sum1 === sum2, [sum1, sum2]);
check('the credit account is income (Max was told: "It\'s still counted as income, same as today")', acct(T2, 'Customer credits held (extra paid, not yet on an invoice)').kind === 'income' && acct(T2, 'Customer credits held (extra paid, not yet on an invoice)').account_group === 'Income');
check('a plan whose old account is not in the totals moves nothing', JSON.stringify(H.applyFollowToTotals([TOT[1]], [plan])) === JSON.stringify([TOT[1]]));
var L2 = H.applyFollowToLines(TXN.concat([side('2026-06-01', 9, 5000, 'Uncategorized Income', { wave_transaction_id: 'T9' })]), [plan]);
var pieces = L2.filter(function (l) { return l.hub_follow; });
check('the deposit\'s line becomes its pieces, which add up to the whole deposit', pieces.length === 2 && pieces[0].credit_minor + pieces[1].credit_minor === 100000 && pieces[0].hub_follow.piece === 1 && pieces[1].hub_follow.pieces === 2, pieces);
check('the bank line names the pieces\' accounts; other lines are untouched', /Sales \(invoiced in the Hub\)/.test(L2[0].other_accounts) && /Customer credits held/.test(L2[0].other_accounts) && L2[L2.length - 1].account_name === 'Uncategorized Income' && !L2[L2.length - 1].hub_follow);
var IEL = IE.ieLinesFromWave(pieces, IE.waveBanksByTxn(TXN));
check('Tax portal line detail: each piece says it follows KTC transactions, names the invoice / the customer, and is changed there (never moved here)', IEL.length === 2 && /Follows KTC transactions: part 1 of 2/.test(IEL[0].description) && IEL[0].ref === 'Invoice FIXTURE 101 · FIXTURE CO' && IEL[1].party === 'FIXTURE CO' && IEL[0].move === null && /change it there/.test(IEL[0].no_move), IEL);
check('a piece with its rest shows the account it stayed in', (function () { var l = H.applyFollowToLines(TXN2, [planRest]); var r = l.filter(function (x) { return x.hub_follow && x.hub_follow.kind === 'rest'; }); return r.length === 1 && r[0].account_name === 'Customer payments not matched to a Hub invoice' && r[0].credit_minor === 30000; })());
check('followSummary says the split in one line', H.followSummary(plan) === 'Sales (invoiced in the Hub) $600.00 + Customer credits held (extra paid, not yet on an invoice) $400.00 — follows KTC transactions (was Uncategorized Income)', H.followSummary(plan));

console.log('4. Customers & balances: Credit we hold');
function inv(id, cust, date, total, o) { return Object.assign({ id: id, invoice_number: 'FIXTURE ' + id, accounting_customer_id: cust, invoice_date: date, due_date: null, total_amount: total, wave_imported_paid: 0, record_status: 'active', currency: 'USD', wave_business_id: US, source: 'hub', release_number: '' }, o || {}); }
function pay(id, invId, date, amount) { return { id: id, accounting_invoice_id: invId, payment_date: date, amount: amount, voided: false, sync_status: 'synced' }; }
var customers = [{ id: 'a', company_name: 'Fixture Co', business_tag: null }, { id: 'b', company_name: 'Fixture Two', business_tag: null }];
var invoices = [inv(1, 'a', '2026-06-01', 600), inv(2, 'a', '2026-07-01', 500), inv(3, 'a', '2026-01-10', 300)];
var payments = [pay('p1', 1, '2026-06-18', 600)];
var credits = [
  { id: 'c1', accounting_customer_id: 'a', amount: 400, status: 'open', notes: 'Overpayment on invoice FIXTURE 1', created_at: '2026-06-18T10:00:00Z', wave_business_id: US },
  { id: 'c2', accounting_customer_id: 'b', amount: 50, status: 'open', notes: 'Overpayment on invoice FIXTURE 9', created_at: '2026-06-20T10:00:00Z', wave_business_id: US },
  { id: 'c3', accounting_customer_id: 'a', amount: 999, status: 'void', notes: 'old', created_at: '2026-06-18T10:00:00Z', wave_business_id: US },
  { id: 'c4', accounting_customer_id: 'a', amount: 77, status: 'open', notes: 'egypt', created_at: '2026-06-18T10:00:00Z', wave_business_id: 'QnVzaW5lc3M6b3RoZXI=' }
];
function run(o) { return C.buildCustomersOverview(Object.assign({ invoices: invoices, payments: payments, customers: customers, credits: credits, from: '2026-06-01', to: '2026-12-31', today: '2026-12-13', business: 'US' }, o || {})); }
var rep = run();
var ra = rep.rows.filter(function (r) { return r.customer_id === 'a'; })[0];
check('the credit we hold is on the customer: $400 (void credits and another side\'s credits never count)', ra.credit_held === 400 && ra.credits.length === 1 && ra.credits[0].from_invoice === 'FIXTURE 1', ra);
check('still owed $500, and $100 after the credit we hold', ra.owed === 500 && ra.owed_after_credit === 100, [ra.owed, ra.owed_after_credit]);
var v1 = ra.invoices.filter(function (v) { return v.number === 'FIXTURE 1'; })[0];
check('the overpaid invoice says the extra was kept as credit', v1.status === 'paid' && v1.credit_kept === 400, v1);
check('Use credit can go on ANY open invoice of the customer, the older one outside the period too (oldest first)', ra.open_invoices.length === 2 && ra.open_invoices[0].number === 'FIXTURE 3' && ra.open_invoices[1].balance_cents === 50000, ra.open_invoices);
var rb = rep.rows.filter(function (r) { return r.customer_id === 'b'; })[0];
check('a customer with a credit and no invoice in the period is still listed (money not lost)', rb && rb.credit_held === 50 && rb.invoice_count === 0);
check('the totals carry the credits we hold and what is owed after them', rep.totals.credit_held === 450 && rep.totals.owed === 500 && rep.totals.owed_after_credit === 50, rep.totals);
check('the Egypt side never shows a KTC credit (US and Egypt are never combined)', run({ business: 'EG' }).rows.every(function (r) { return !r.credit_held; }));
var lim = run({ floor: '2026-06-19' });
check('someone limited to a history window does not get a credit kept before it — counted apart', lim.credit_hidden_count === 1 && lim.rows.every(function (r) { return r.customer_id !== 'a' || r.credit_held === 0; }) && lim.rows.some(function (r) { return r.customer_id === 'b' && r.credit_held === 50; }), lim.rows.map(function (r) { return [r.customer_id, r.credit_held]; }));
check('without Managerial accounting insight the per-customer credit total is withheld like the other totals', C.maskOverviewInsight(rep, false).rows.every(function (r) { return r.credit_held === null && r.owed_after_credit === null; }));
check('a credit that says it came from an invoice that is NOT fully paid is flagged on that invoice', (function () { var x = run({ payments: [] }); var a = x.rows.filter(function (r) { return r.customer_id === 'a'; })[0]; var v = a.invoices.filter(function (i) { return i.number === 'FIXTURE 1'; })[0]; return v.status === 'unpaid' && v.credit_kept === 400; })());
var V = require('../src/components/CustomersOverviewTab.jsx');
function html(props) { return RS.renderToStaticMarkup(React.createElement(V.CustomersOverviewView, Object.assign({ report: C.maskOverviewTotals(rep, true), open: null, onOpen: function () {}, search: '', onlyOwing: false, onOpenInvoice: function () {} }, props))); }
var h0 = html({});
check('the screen has a "Credit we hold (today)" column with 💳 $400.00 and "$100.00 after the credit we hold"', /Credit we hold \(today\)/.test(h0) && /💳 \$400\.00/.test(h0) && /\$100\.00 after the credit we hold/.test(h0), h0.slice(0, 600));
var h1 = html({ open: 'a', canUseCredit: true, onUseCredit: function () { return Promise.resolve({ ok: true }); } });
check('opening the customer shows the credit, where it came from, and a "Put on invoice" control listing the open invoices', /Credit we hold for Fixture Co: \$400\.00/.test(h1) && /extra paid on invoice FIXTURE 1/.test(h1) && /Put on invoice/.test(h1) && /FIXTURE 3 · 2026-01-10/.test(h1));
check('the paid invoice reads "Paid $600.00 + $400.00 extra kept as credit"', /Paid \$600\.00 \+ \$400\.00 extra kept as credit/.test(h1));
check('without Payments: Match there is no button, and the screen says why', !/Put on invoice/.test(html({ open: 'a', canUseCredit: false })) && /needs Payments: Match/.test(html({ open: 'a', canUseCredit: false })));

console.log('5. the wiring (source)');
var tp = read('src/app/api/accounting/tax-pack/route.js');
check('the Tax pack / Tax portal reads KTC Wave through the follow (every report of the route)', /import \{ waveTotalsFollow as waveTotals, waveLinesFollow as waveLines, followNote \} from '..\/..\/..\/..\/lib\/hub-follow-server'/.test(tp) && !/^\s*isMissing, waveTotals, waveLines,/m.test(tp) && (tp.match(/addNote\(out, await followNote\(db, from, to\)\)/g) || []).length === 2);
var ch = read('src/lib/category-hub-server.js');
check('category matching (which writes real moves) keeps reading the tax record as saved — never the follow', /import \{ waveLines, waveTotals, isMissing \} from '.\/tax-pack-server'/.test(ch) && !/from '.\/hub-follow/.test(ch) && /export async function ktcFollowPairs\(db, from, to\)/.test(ch));
var hs = read('src/lib/hub-follow-server.js');
check('the follow reads invoice payments, OPEN credits and OPEN parked money, KTC lines only, up to 31 Oct 2026, once per request', /from\('customer_credits'\)[^\n]*\.eq\('status', 'open'\)/.test(hs) && /from\('unapplied_deposits'\)[^\n]*\.eq\('status', 'open'\)/.test(hs) && /x\.wave_business_id !== US_WAVE_BUSINESS_ID/.test(hs) && /FOLLOW_LAST_DAY = '2026-10-31'/.test(read('src/lib/hub-follow.js')) && /new WeakMap\(\)/.test(hs));
check('if KTC transactions cannot be read, the tax record is shown as saved and the screen says so (nothing guessed)', /could not be read just now, so customer deposits show as the tax record saved them/.test(hs));
var er = read('src/app/api/accounting/expense-rules/route.js');
check('KTC transactions list: open credits count as placed, with the customer\'s name; parked is sent apart', /from\('customer_credits'\)\.select\('id, source_transaction_id, amount, status, accounting_customer_id'\)\.eq\('status','open'\)/.test(er.replace(/\s+/g, ' ').replace(/', '/g, "', '")) || /customer_credits/.test(er) && /credit_held: creditBy\[t7\.id\] \|\| 0/.test(er) && /parked: parkedBy\[t7\.id\] \|\| 0/.test(er));
var at = read('src/components/AllTransactionsTab.jsx');
check('the Uncategorized button uses the one rule (partly placed and parked lines are listed) and says how much still needs a home', /if \(fCat === 'uncategorized' && !needsPlacing\(t\)\) \{ return false; \}/.test(at) && /still needs a home/.test(at) && /credit held/.test(at));
var bl = read('src/app/api/accounting/bills/route.js');
check('the match popup counts open credits as placed and says when a deposit is over', /kind:'credit'|kind: 'credit'/.test(bl) && /over_by: Math\.max\(0, r2\(apDm - amtDm\)\)/.test(bl));
var ac = read('src/app/api/accounting/accountant/route.js'); var pt = read('src/components/accounting-portal/PortalTransactions.jsx');
check('Tax portal → Transactions: the line\'s detail lists the credit held and the money parked, and one line says where all the money went', /credits: credits3, parked: parked3, placed: placed3/.test(ac) && /Where the money went: /.test(pt) && /Credit held from this line/.test(pt) && /l\.tax_follow \|\| l\.tax_account/.test(pt));
var cr = read('src/app/api/accounting/customers-overview/route.js');
check('Customers & balances reads the open credits and says if Use credit is allowed (Payments: Match, checked again by bank-write)', /from\('customer_credits'\)[^\n]*\.eq\('status', 'open'\)/.test(cr) && /report\.can_use_credit = /.test(cr) && /'payments\.match'/.test(cr));
check('Use credit is the existing apply_credit step (no new way to write money)', /action: 'apply_credit'/.test(read('src/components/CustomersOverviewTab.jsx')) && /export function ApplyCredit/.test(read('src/components/CustomerBalances.jsx')));
var NEW = ['src/lib/bank-line-placed.js', 'src/lib/hub-follow.js', 'src/lib/hub-follow-server.js'];
check('the examples in the new files use made-up names only (the repo is public)', /credit held for FIXTURE CO/.test(read(NEW[0])) && /invoice FIXTURE 101 · FIXTURE CO/.test(read(NEW[1])) && NEW.every(function (f) { return !/\$[0-9]{1,3},[0-9]{3}\.[0-9]{2}/.test(read(f)); }));
// v55.83-AHS: a later build may own the badge — it must then sit ABOVE AHR in What's New (AHR stays listed, above AHQ)
var badgeAHR = (read('src/app/page.jsx').match(/(v55\.83-[A-Z]+)<\/span>/) || [])[1] || '';
check('the badge says v55.83-AHR (or a later build listed above it) and What\'s New has the AHR entry', badgeAHR !== '' && read('src/components/WhatsNewWidget.jsx').indexOf("'" + badgeAHR + "'") > 0 && read('src/components/WhatsNewWidget.jsx').indexOf("'" + badgeAHR + "'") <= read('src/components/WhatsNewWidget.jsx').indexOf("'v55.83-AHR'") && read('src/components/WhatsNewWidget.jsx').indexOf("'v55.83-AHR'") > 0 && read('src/components/WhatsNewWidget.jsx').indexOf("'v55.83-AHR'") < read('src/components/WhatsNewWidget.jsx').indexOf("'v55.83-AHQ'"));

console.log('6. the real server path on a made-up database (reads → tie Hub line ↔ tax record → split)');
function fakeDb(tables, rpcs) {
  var calls = [];
  function q(name) {
    var rows = (tables[name] || []).slice(); var f = []; var lo = 0, hi = null; var single = false;
    var api = {
      select: function () { return api; },
      eq: function (c, v) { f.push(function (r) { return r[c] === v; }); return api; },
      in: function (c, vs) { f.push(function (r) { return vs.indexOf(r[c]) >= 0; }); return api; },
      gte: function (c, v) { f.push(function (r) { return String(r[c]) >= v; }); return api; },
      lte: function (c, v) { f.push(function (r) { return String(r[c]) <= v; }); return api; },
      not: function (c, op, v) { f.push(function (r) { return r[c] !== null && r[c] !== undefined; }); return api; },
      order: function () { return api; },
      range: function (a, b) { lo = a; hi = b; return api; },
      maybeSingle: function () { single = true; return api; },
      then: function (res, rej) { calls.push(name); var out = rows.filter(function (r) { return f.every(function (g) { return g(r); }); }); out = hi === null ? out : out.slice(lo, hi + 1); return Promise.resolve(single ? { data: out[0] || null, error: null } : { data: out, error: null }).then(res, rej); }
    };
    return api;
  }
  return { calls: calls, from: function (n) { return q(n); }, rpc: function (n, a) { calls.push('rpc:' + n + ':' + a.p_from + '..' + a.p_to); return Promise.resolve(rpcs[n](a)); } };
}
var WL = [
  { month_start: '2026-06-01', source_row: 1, posted_date: '2026-06-18', account_name: 'Fixture Checking (1234)', account_group: 'Asset', account_type: 'Cash and Bank', debit_minor: 100000, credit_minor: 0, wave_transaction_id: 'W1', description: 'FIXTURE DEPOSIT', invoice_number: null },
  { month_start: '2026-06-01', source_row: 2, posted_date: '2026-06-18', account_name: 'Uncategorized Income', account_group: 'Income', account_type: 'Uncategorized Income', debit_minor: 0, credit_minor: 100000, wave_transaction_id: 'W1', description: 'FIXTURE DEPOSIT', invoice_number: null },
  { month_start: '2026-06-01', source_row: 3, posted_date: '2026-06-20', account_name: 'Fixture Checking (1234)', account_group: 'Asset', account_type: 'Cash and Bank', debit_minor: 5000, credit_minor: 0, wave_transaction_id: 'W2', description: 'FIXTURE OTHER', invoice_number: null },
  { month_start: '2026-06-01', source_row: 4, posted_date: '2026-06-20', account_name: 'Uncategorized Income', account_group: 'Income', account_type: 'Uncategorized Income', debit_minor: 0, credit_minor: 5000, wave_transaction_id: 'W2', description: 'FIXTURE OTHER', invoice_number: null }
];
function totalsOf(rows) { var by = {}; rows.forEach(function (l) { var k = l.account_name; var t = by[k] || (by[k] = { account_key: l.account_name === 'Uncategorized Income' ? '["income","uncategorized income"]' : '["other","' + l.account_name.toLowerCase() + '"]', account_name: l.account_name, account_group: l.account_group, account_type: l.account_type, kind: l.account_group === 'Income' ? 'income' : 'other', debit_minor: 0, credit_minor: 0, lines: 0 }); t.debit_minor += l.debit_minor; t.credit_minor += l.credit_minor; t.lines += 1; }); return Object.keys(by).map(function (k) { return by[k]; }); }
var RPC = {
  wave_history_ledger_totals: function (a) { return { data: totalsOf(WL.filter(function (l) { return l.posted_date >= a.p_from && l.posted_date <= a.p_to; })), error: null }; },
  wave_history_ledger_lines: function (a) { return { data: a.p_after_month ? [] : WL.filter(function (l) { return l.posted_date >= a.p_from && l.posted_date <= a.p_to; }), error: null }; }
};
var TB = {
  plaid_accounts: [{ plaid_account_id: 'acc1', mask: '1234', type: 'depository', name: 'Fixture checking', wave_business_id: US }],
  bank_transactions: [
    { id: 'h1', date: '2026-06-17', posted_date: '2026-06-18', amount_abs: 1000, direction: 'in', account_id: 'acc1', name: 'FIXTURE DEPOSIT', pending: false, review_status: 'reviewed', wave_business_id: US },
    { id: 'h2', date: '2026-06-20', posted_date: '2026-06-20', amount_abs: 50, direction: 'in', account_id: 'acc1', name: 'FIXTURE OTHER', pending: false, review_status: 'reviewed', wave_business_id: US }
  ],
  accounting_invoice_payments: [{ id: 'p1', bank_transaction_id: 'h1', accounting_invoice_id: 'i1', amount: 600, voided: false, sync_status: 'synced' }],
  customer_credits: [{ id: 'c1', source_transaction_id: 'h1', amount: 400, status: 'open', accounting_customer_id: 'k1' }],
  unapplied_deposits: [],
  accounting_invoices: [{ id: 'i1', invoice_number: 'FIXTURE 101', wave_invoice_id: null, accounting_customer_id: 'k1' }],
  accounting_customers: [{ id: 'k1', company_name: 'FIXTURE CO', contact_name: null }]
};
var HS = require('../src/lib/hub-follow-server.js');
(async function () {
  var db = fakeDb(TB, RPC);
  var t = await HS.waveTotalsFollow(db, '2026-06-01', '2026-06-30');
  var cr = acct(t.rows, 'Customer credits held (extra paid, not yet on an invoice)'); var sh = acct(t.rows, 'Sales (invoiced in the Hub)'); var un = acct(t.rows, 'Uncategorized Income');
  check('June totals: the $1,000 deposit is split $600 Sales (invoiced in the Hub) + $400 Customer credits held; the untouched $50 stays in Uncategorized Income', t.followed === 1 && sh && sh.credit_minor === 60000 && cr && cr.credit_minor === 40000 && un.credit_minor === 5000, t.rows);
  var l = await HS.waveLinesFollow(db, '2026-06-01', '2026-06-30');
  check('June lines: the deposit\'s line is replaced by its two pieces (they add up to $1,000)', l.complete === true && l.rows.filter(function (x) { return x.hub_follow; }).reduce(function (s, x) { return s + x.credit_minor; }, 0) === 100000);
  var nPairs = db.calls.filter(function (c) { return c === 'rpc:wave_history_ledger_totals:2000-01-01..2026-10-31'; }).length;
  check('one request reads what KTC transactions holds once, and the tie once for the same dates', db.calls.filter(function (c) { return c === 'customer_credits'; }).length === 1 && nPairs === 1, db.calls);
  var db2 = fakeDb(TB, RPC);
  var early = await HS.waveTotalsFollow(db2, '2025-01-01', '2025-12-31');
  check('a report of 2025 (before any deposit is held) reads no tie and changes nothing', !early.followed && db2.calls.indexOf('rpc:wave_history_ledger_totals:2000-01-01..2026-10-31') < 0);
  var late = await HS.waveTotalsFollow(fakeDb(TB, RPC), '2026-11-01', '2026-11-30');
  check('from 1 Nov 2026 (the Hub books are KTC\'s book) nothing is followed', !late.followed);
  var byHub = await HS.followByHub(fakeDb(TB, RPC), '2026-06-01', '2026-06-30');
  check('Tax portal → Transactions gets the split for the Hub line', byHub.h1 && byHub.h1.pieces.length === 2 && !byHub.h2);
  var dbOver = fakeDb(Object.assign({}, TB, { customer_credits: [{ id: 'c1', source_transaction_id: 'h1', amount: 500, status: 'open', accounting_customer_id: 'k1' }] }), RPC);
  var o = await HS.waveTotalsFollow(dbOver, '2026-06-01', '2026-06-30');
  var note = await HS.followNote(dbOver, '2026-06-01', '2026-06-30');
  check('an over-placed deposit is not split and the screen names it (date, amount, over by)', !o.followed && /2026-06-18 \$1,000\.00 \(over by \$100\.00\)/.test(note || ''), note);
  var dbBad = fakeDb(TB, RPC); dbBad.from = function (n) { if (n === 'customer_credits') { return { select: function () { return this; }, eq: function () { return this; }, not: function () { return this; }, order: function () { return this; }, range: function () { return Promise.resolve({ data: null, error: { message: 'down' } }); } }; } return fakeDb(TB, RPC).from(n); };
  var b = await HS.waveTotalsFollow(dbBad, '2026-06-01', '2026-06-30');
  var nb = await HS.followNote(dbBad, '2026-06-01', '2026-06-30');
  check('KTC transactions cannot be read → the tax record as saved, and the screen says so', !b.followed && acct(b.rows, 'Uncategorized Income').credit_minor === 105000 && /could not be read just now/.test(nb || ''));
  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  if (failN) { process.exit(1); }
})().catch(function (e) { console.log('  ✗ the server path threw: ' + (e && e.stack)); process.exit(1); });

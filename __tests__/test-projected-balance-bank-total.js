// Projected balance on Books Home: the bank money it starts from (Max, 24 Dec 2026, after the plan and the picture).
// Before: every saved balance of the company was added, so card debt counted as cash, the investment accounts counted as bank
// money, the cash side of a brokerage account counted twice, an account removed from the company still counted, and a balance
// was only as new as the day its bank was linked.
// Here: the real rule, the real database helpers on a stand-in database, and the real screen parts, on made-up accounts.
// Nothing here touches a database, and no real account, name or amount is used.
var path = require('path'); var fs = require('fs');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var React = require('react'); global.React = React; var RS = require('react-dom/server');
var B = require(path.join(root, 'src/lib/bank-total.js'));
var S = require(path.join(root, 'src/lib/bank-total-server.js'));
var V = require(path.join(root, 'src/components/ProjectedBalance.jsx'));
var PRIV = require(path.join(root, 'src/lib/private-accounts-server.js')); // the Hub's own private-accounts filter, as the route hands it in
function R(p) { return fs.readFileSync(path.join(root, p), 'utf8'); }
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 900))); }
function same(label, got, want) { check(label, JSON.stringify(got) === JSON.stringify(want), { got: got, want: want }); }
console.log('Projected balance — the bank money, counted once');

// ── made-up company: two banks, one card company, one brokerage ──
var INST = { north1: 'North Sample Bank', north2: 'North Sample Bank', south: 'South Sample Bank', cards: 'Sample Card Company', brok1: 'Harbor Sample Brokerage', brok2: 'Harbor Sample Brokerage' };
function acct(id, conn, name, mask, type, bal, at, o) { return Object.assign({ plaid_account_id: id, connection_id: conn, name: name, official_name: null, mask: mask, type: type, current_balance: bal, iso_currency: 'USD', updated_at: at, excluded_wave_business_id: null }, o || {}); }
var CHECKING_OLD = acct('chk-old', 'north1', 'Sample Checking', '1111', 'depository', '5000.00', '2026-12-02T16:00:00Z');
var CHECKING_NEW = acct('chk-new', 'north2', 'Sample Checking', '1111', 'depository', '4200.10', '2026-12-23T09:00:00Z');
var SAVINGS = acct('sav', 'north2', 'Sample Savings', '2222', 'depository', '10000.20', '2026-12-23T09:00:00Z');
var MAIN_CARD = acct('card-main', 'cards', 'Sample Gold Card®', '3333', 'credit', '900.30', '2026-12-22T09:00:00Z');
var EXTRA_CARD = acct('card-extra', 'cards', 'Additional Sample Gold Card', '4444', 'credit', '250.00', '2026-12-22T09:00:00Z');
var OTHER_CARD = acct('card-other', 'north2', 'Sample Visa', '5555', 'credit', '100.00', '2026-12-23T09:00:00Z');
var INVEST = acct('inv', 'brok1', 'Sample Brokerage ...6666', '6666', 'investment', '80000.00', '2026-12-23T09:00:00Z');
var BROK_CASH = acct('inv-cash', 'brok1', 'Sample Brokg Cash ...7777', '7777', 'depository', '1500.00', '2026-12-23T09:00:00Z');
var NO_BAL = acct('stmt', 'south', 'Statement Only Checking', '8888', 'depository', null, '2026-11-01T09:00:00Z');
var ALL = [CHECKING_OLD, CHECKING_NEW, SAVINGS, MAIN_CARD, EXTRA_CARD, OTHER_CARD, INVEST, BROK_CASH, NO_BAL];
function total(rows, o) { return B.bankTotal(rows, Object.assign({ institutions: INST, today: '2026-12-24', companyId: 'CO-1' }, o || {})); }
function kinds(t) { var m = {}; t.accounts.forEach(function (a) { m[a.mask] = a.kind; }); return m; }

// The way it was added before this build, kept here only to show the difference on the same accounts.
function oldWay(rows) {
  var byMask = {};
  rows.forEach(function (a) { if (a.current_balance === null || a.current_balance === undefined) { return; } var k = a.mask || a.name || '?'; if (!byMask[k] || String(a.updated_at || '') > String(byMask[k].updated_at || '')) { byMask[k] = a; } });
  var tot = 0; Object.keys(byMask).forEach(function (k) { tot = Math.round((tot + (Number(byMask[k].current_balance) || 0)) * 100) / 100; });
  return tot;
}

// ── 1. the whole picture ──
var T = total(ALL);
same('1a bank accounts: checking (newest copy) + savings', T.bank, 14200.30);
same('1b owed on cards: the main card and the other bank’s card, not the additional card', T.cards, 1000.30);
same('1c the projection starts from bank less cards', T.total, 13200.00);
same('1d investments stand apart', T.investments, 80000.00);
same('1e the cash side of the brokerage account stands apart', T.brokerage_cash, 1500.00);
same('1f the additional card stands apart', T.cards_inside, 250.00);
same('1g what each account is', kinds(T), { '1111': 'bank', '2222': 'bank', '3333': 'card', '5555': 'card', '6666': 'investment', '7777': 'brokerage_cash', '4444': 'card_inside' });
same('1h the old way on the same accounts added everything: cards, investments and the brokerage cash a second time', oldWay(ALL), 96950.60);
check('1i the difference between the old and the new total is explained to the cent', Math.round((oldWay(ALL) - T.total) * 100) === Math.round((2 * T.cards + T.cards_inside + T.investments + T.brokerage_cash) * 100), { old: oldWay(ALL), now: T.total });
same('1j an account with no saved balance is named and not counted', T.no_balance, [{ name: 'Statement Only Checking', mask: '8888' }]);
same('1k the old keys are still there for a screen that was opened before this build', [typeof T.total, T.as_of, T.accounts[0].name, T.accounts[0].mask, typeof T.accounts[0].balance], ['number', '2026-12-23', 'Sample Savings', '2222', 'number']);

// ── 2. detail against totals ──
function sumOf(t, kind) { var c = 0; t.accounts.forEach(function (a) { if (a.kind === kind) { c += Math.round(a.balance * 100); } }); return c / 100; }
check('2a the listed bank accounts add up to the bank line', sumOf(T, 'bank') === T.bank);
check('2b the listed cards add up to the cards line', sumOf(T, 'card') === T.cards);
check('2c the listed investments add up to the investments line', sumOf(T, 'investment') === T.investments);
check('2d counted is +1 for a bank account, −1 for a card, 0 for everything else', T.accounts.every(function (a) { return a.counted === (a.kind === 'bank' ? 1 : a.kind === 'card' ? -1 : 0); }));
var signed = 0; T.accounts.forEach(function (a) { signed += a.counted * Math.round(a.balance * 100); });
check('2e the signed list equals the total to the cent', signed / 100 === T.total, { signed: signed / 100, total: T.total });
check('2f every real account appears once', T.accounts.length === 7 && T.accounts.filter(function (a) { return a.mask === '1111'; }).length === 1);
same('2g cents never drift: 0.10 + 0.20 + 0.30', total([acct('a', 'north1', 'A', '0001', 'depository', '0.10', '2026-12-23T00:00:00Z'), acct('b', 'north1', 'B', '0002', 'depository', '0.20', '2026-12-23T00:00:00Z'), acct('c', 'north1', 'C', '0003', 'depository', '0.30', '2026-12-23T00:00:00Z')]).total, 0.6);

// ── 3. cards are never cash ──
same('3a a card alone makes the total negative, never positive', total([MAIN_CARD]).total, -900.30);
same('3b a card the bank owes us on (a credit) adds', total([SAVINGS, acct('cr', 'cards', 'Sample Gold Card', '3333', 'credit', '-40.00', '2026-12-22T09:00:00Z')]).total, 10040.20);
same('3c a card with nothing owed changes nothing', total([SAVINGS, acct('z', 'cards', 'Sample Gold Card', '3333', 'credit', '0.00', '2026-12-22T09:00:00Z')]).total, 10000.20);
check('3d type is read whatever its capitals', total([acct('x', 'cards', 'Sample Gold Card', '3333', 'CREDIT', '10.00', '2026-12-22T09:00:00Z')]).total === -10);
same('3e a checking account and a card with the SAME last 4 at the same bank are two accounts: the fresher card never swallows the checking account',
  (function () { var t = total([acct('dep', 'north2', 'Sample Checking', '1234', 'depository', '10000.00', '2026-12-20T09:00:00Z'), acct('crd', 'north2', 'Sample Visa', '1234', 'credit', '3000.00', '2026-12-23T09:00:00Z')]); return [t.bank, t.cards, t.total, t.accounts.length]; })(), [10000, 3000, 7000, 2]);

// ── 4. an additional card is inside its main card, and only its own main card ──
same('4a with its main card: not subtracted twice', total([SAVINGS, MAIN_CARD, EXTRA_CARD]).cards, 900.30);
same('4b without its main card: subtracted (the debt is real and nothing else holds it)', total([SAVINGS, EXTRA_CARD]).cards, 250.00);
same('4c a main card of another product does not swallow it', total([SAVINGS, acct('p', 'cards', 'Sample Platinum Card', '3333', 'credit', '900.30', '2026-12-22T09:00:00Z'), EXTRA_CARD]).cards, 1150.30);
same('4d a main card of the same name at another card company does not swallow it', total([SAVINGS, acct('p2', 'north2', 'Sample Gold Card', '3333', 'credit', '900.30', '2026-12-22T09:00:00Z'), EXTRA_CARD]).cards, 1150.30);
same('4e a main card with no saved balance does not swallow it', total([SAVINGS, acct('p3', 'cards', 'Sample Gold Card', '3333', 'credit', null, '2026-12-22T09:00:00Z'), EXTRA_CARD]).cards, 250.00);
check('4f the name rule', B.isAdditionalCardName({ name: 'Additional Sample Gold Card' }) && B.isAdditionalCardName({ name: 'Gold', official_name: 'Additional Sample Gold Card' }) && !B.isAdditionalCardName({ name: 'Sample Gold Card with additional rewards' }) && B.cardProducts({ name: 'Additional Sample Gold Card' })[0] === B.cardProducts({ name: 'Sample Gold Card®' })[0]);
same('4g the bank wrote “Additional” only in the card’s second name: still inside its main card',
  total([SAVINGS, acct('m', 'cards', 'Gold', '3333', 'credit', '900.00', '2026-12-22T09:00:00Z', { official_name: 'Sample Gold Card' }), acct('x', 'cards', 'Gold Card 2', '4444', 'credit', '100.00', '2026-12-22T09:00:00Z', { official_name: 'Additional Sample Gold Card' })]).cards, 900);
same('4h two different cards whose second name is the same general word (“CREDIT CARD”): the additional card is NOT hidden inside the other product, its debt is subtracted',
  (function () { var t = total([SAVINGS, acct('pl', 'cards', 'Platinum Card', '3333', 'credit', '900.00', '2026-12-22T09:00:00Z', { official_name: 'CREDIT CARD' }), acct('ag', 'cards', 'Additional Gold Card', '4444', 'credit', '100.00', '2026-12-22T09:00:00Z', { official_name: 'CREDIT CARD' })]); return [t.cards, t.cards_inside, kinds(t)['4444']]; })(), [1000, 0, 'card']);
same('4i an additional card is read only by the name that says “Additional”; a main card by both of its names', [B.cardProducts({ name: 'Additional Gold Card', official_name: 'CREDIT CARD' }), B.cardProducts({ name: 'Gold', official_name: 'Additional Sample Gold Card' }), B.cardProducts({ name: 'Platinum Card', official_name: 'CREDIT CARD' })], [['goldcard'], ['samplegoldcard'], ['platinumcard', 'creditcard']]);

// ── 5. investments and the cash side of a brokerage account ──
same('5a an investment account alone: nothing counted as bank money', total([INVEST]).total, 0);
same('5b the brokerage cash is left out when the same bank holds an investment account', total([SAVINGS, INVEST, BROK_CASH]).bank, 10000.20);
same('5c the bank re-connected: a second link writes the brokerage cash and the investment again, still counted once and not as bank money',
  (function () { var t = total([SAVINGS, INVEST, BROK_CASH, acct('inv2', 'brok2', 'Sample Brokerage ...6666', '6666', 'investment', '80100.00', '2026-12-24T09:00:00Z'), acct('inv-cash2', 'brok2', 'Sample Brokg Cash ...7777', '7777', 'depository', '1600.00', '2026-12-24T09:00:00Z')]); return [t.bank, t.investments, t.brokerage_cash, t.accounts.length]; })(), [10000.20, 80100.00, 1600.00, 3]);
same('5d an investment account with no saved balance still marks its cash side', total([SAVINGS, acct('inv0', 'brok1', 'Sample Brokerage ...6666', '6666', 'investment', null, '2026-12-23T09:00:00Z'), BROK_CASH]).bank, 10000.20);
same('5e an account with that name at a bank that holds NO investment account is ordinary bank money (never dropped on its name alone)', total([SAVINGS, acct('odd', 'south', 'Sample Brokg Cash', '7777', 'depository', '1500.00', '2026-12-23T09:00:00Z')]).bank, 11500.20);
check('5f the name rule', B.isBrokerageCashName({ name: 'Sample Brokg Cash ...7777' }) && B.isBrokerageCashName({ name: 'X', official_name: 'Brokerage Cash Account' }) && B.isBrokerageCashName({ name: 'Brokerage-Cash' }) && B.isBrokerageCashName({ name: 'Brokerage Account Cash' }) && B.isBrokerageCashName({ name: 'Cash (Brokerage)' }) &&
  !B.isBrokerageCashName({ name: 'Cash Rewards Checking' }) && !B.isBrokerageCashName({ name: 'Broker Fees' }) && !B.isBrokerageCashName({ name: 'Brokerage', official_name: 'Cash Checking' }));
check('5g type brokerage counts as an investment account', total([acct('b', 'brok1', 'Sample', '6666', 'brokerage', '10.00', '2026-12-23T09:00:00Z')]).investments === 10);
same('5h the investment account is hidden from this reader (private): its cash side still is NOT bank money for them',
  (function () { var t = total([SAVINGS, BROK_CASH], { investmentBanks: B.investmentBanksOf([SAVINGS, INVEST, BROK_CASH], INST) }); return [t.bank, t.brokerage_cash]; })(), [10000.20, 1500]);
same('5i only the bank’s first word leaves investmentBanksOf, never a name or an amount', B.investmentBanksOf([SAVINGS, INVEST, BROK_CASH], INST), { harbor: true });
same('5j the investment account sits on a link whose bank is not known: the brokerage cash at a named bank is still set apart (it cannot be ruled out, so it is never added as cash)',
  (function () { var t = B.bankTotal([SAVINGS, acct('iu', 'unk', 'Sample Brokerage', '6666', 'investment', '80000.00', '2026-12-23T09:00:00Z'), acct('bc', 'north2', 'Brokerage Cash', '7777', 'depository', '500.00', '2026-12-23T09:00:00Z')], { institutions: { north2: 'North Sample Bank', unk: 'Unknown Bank' }, today: '2026-12-24' }); return [t.bank, t.brokerage_cash]; })(), [10000.20, 500]);
same('5k the brokerage cash itself sits on a link whose bank is not known, and the company holds an investment account somewhere: set apart too',
  (function () { var t = B.bankTotal([SAVINGS, INVEST, acct('bc', 'unk', 'Brokerage Cash', '7777', 'depository', '500.00', '2026-12-23T09:00:00Z')], { institutions: Object.assign({ unk: '' }, INST), today: '2026-12-24' }); return [t.bank, t.brokerage_cash]; })(), [10000.20, 500]);

// ── 6. anything else is shown apart, never added ──
var odd = total([SAVINGS, acct('loan', 'north2', 'Sample Loan', '9001', 'loan', '50000.00', '2026-12-23T09:00:00Z'), acct('nt', 'north2', 'No Type', '9002', null, '700.00', '2026-12-23T09:00:00Z'), acct('eur', 'north2', 'Euro Checking', '9003', 'depository', '300.00', '2026-12-23T09:00:00Z', { iso_currency: 'EUR' })]);
same('6a a loan, an account with no type and an account in another currency are not in the total', [odd.total, odd.other], [10000.20, 51000.00]);
check('6b a deposit account with no currency written is read as US dollars', total([acct('n', 'north2', 'N', '9004', 'depository', '5.00', '2026-12-23T09:00:00Z', { iso_currency: null })]).bank === 5);
check('6c cash on hand with a balance counts as bank money', total([acct('cash', 'north2', 'Cash on Hand', 'CASH', 'cash', '20.00', '2026-12-23T09:00:00Z')]).bank === 20);
var GONE = acct('gone', 'north2', 'Sample Money Market', '4321', 'depository', '110000.00', '2026-12-23T09:00:00Z', { excluded_wave_business_id: 'CO-1' });
same('6d an account REMOVED from this company in Bank accounts is shown apart and never counted', (function () { var t = total([SAVINGS, GONE]); return [t.bank, t.total, t.removed, kinds(t)['4321'], t.accounts.filter(function (a) { return a.mask === '4321'; })[0].counted]; })(), [10000.20, 10000.20, 110000, 'removed', 0]);
same('6e removed from ANOTHER company only: still this company’s money', total([SAVINGS, acct('gone2', 'north2', 'Sample Money Market', '4321', 'depository', '110000.00', '2026-12-23T09:00:00Z', { excluded_wave_business_id: 'CO-2' })]).bank, 120000.20);
same('6f removed on one bank link, still the company’s on another: counted once, with the copy that still belongs',
  (function () { var t = total([SAVINGS, GONE, acct('here', 'north1', 'Sample Money Market', '4321', 'depository', '90000.00', '2026-12-10T09:00:00Z')]); return [t.bank, t.removed, t.accounts.filter(function (a) { return a.mask === '4321'; }).length]; })(), [100000.20, 0, 1]);
same('6g a removed card is not subtracted either', total([SAVINGS, acct('gc', 'cards', 'Sample Gold Card', '3333', 'credit', '500.00', '2026-12-23T09:00:00Z', { excluded_wave_business_id: 'CO-1' })]).total, 10000.20);
same('6h a removed account with no balance is not listed as “no saved balance” (it is not the company’s any more)', total([SAVINGS, acct('g0', 'north2', 'Old', '4322', 'depository', null, '2026-12-23T09:00:00Z', { excluded_wave_business_id: 'CO-1' })]).no_balance, []);
same('6i the list says when the winning balance sits on a bank link that was deleted', (function () { var t = total([CHECKING_OLD, SAVINGS], { deadLinks: { north1: true } }); return [t.accounts.filter(function (a) { return a.mask === '1111'; })[0].link_removed, t.accounts.filter(function (a) { return a.mask === '2222'; })[0].link_removed]; })(), [true, undefined]);
var BACK = Object.assign({}, GONE, { excluded_wave_business_id: null });
same('6j both directions: removed from the company it leaves the total, put back in Bank accounts it counts again, removed again it leaves again', [total([SAVINGS, GONE]).bank, total([SAVINGS, BACK]).bank, total([SAVINGS, BACK]).removed, total([SAVINGS, GONE]).bank], [10000.20, 120000.20, 0, 10000.20]);
same('6k both directions for a balance: the bank sends a lower one, then a higher one, and the total follows each time', [total([acct('m', 'north2', 'Sample Checking', '1111', 'depository', '900.00', '2026-12-22T09:00:00Z')]).total, total([acct('m', 'north2', 'Sample Checking', '1111', 'depository', '400.00', '2026-12-23T09:00:00Z')]).total, total([acct('m', 'north2', 'Sample Checking', '1111', 'depository', '1500.00', '2026-12-24T09:00:00Z')]).total], [900, 400, 1500]);
same('6l one account on two bank links: the copy taken out of the company has a balance, the copy that still belongs has none yet. It is the company’s account with NO saved balance, never “removed”',
  (function () { var t = total([SAVINGS, acct('out', 'north2', 'Sample Money Market', '4321', 'depository', '50000.00', '2026-12-23T09:00:00Z', { excluded_wave_business_id: 'CO-1' }), acct('in', 'north1', 'Sample Money Market', '4321', 'depository', null, '2026-12-23T09:00:00Z')]); return [t.bank, t.removed, t.accounts.some(function (a) { return a.mask === '4321'; }), t.no_balance]; })(), [10000.20, 0, false, [{ name: 'Sample Money Market', mask: '4321' }]]);
same('6m the payroll words are the Hub’s own: payroll anywhere in the name, or wages, salary, salaries and the rest of its list; an ordinary name is not', [B.isPayrollAccountName({ name: 'Sample Payroll Checking' }), B.isPayrollAccountName({ name: 'PAYROLLACCT' }), B.isPayrollAccountName({ name: 'Wages' }), B.isPayrollAccountName({ name: 'X', official_name: 'Staff Salaries Account' }), B.isPayrollAccountName({ name: 'Gross Pay' }), B.isPayrollAccountName({ name: 'Sample Checking' }), B.isPayrollAccountName({ name: 'Wagestaff Checking' }), B.isPayrollAccountName(null)], [true, true, true, true, true, false, false, false]);
check('6n that word list is the same as the Hub’s payroll list in the tax pack (if that list changes, this one must follow)', (function () { var m = /export var PAYROLL_RE = \/(.+)\/i;/.exec(R('src/lib/tax-pack-reports.js')); return !!m && m[1] === B.PAYROLL_NAME_WORDS.source; })(), B.PAYROLL_NAME_WORDS.source);

// ── 7. one real account once ──
same('7a two links of one account: the newest balance wins', total([CHECKING_OLD, CHECKING_NEW]).bank, 4200.10);
same('7b the order of the rows does not matter', total([CHECKING_NEW, CHECKING_OLD]).bank, 4200.10);
same('7c a newer copy with no balance never wins over a saved balance', total([CHECKING_OLD, acct('e', 'north2', 'Sample Checking', '1111', 'depository', null, '2026-12-24T09:00:00Z')]).bank, 5000.00);
same('7d the same last 4 at two different banks are two accounts', total([CHECKING_NEW, acct('s', 'south', 'Other Checking', '1111', 'depository', '77.00', '2026-12-23T09:00:00Z')]).bank, 4277.10);
same('7e a copy sits on a link whose bank name cannot be read: for THAT last 4 the bank is left out, so the account is never counted twice', B.bankTotal([CHECKING_OLD, CHECKING_NEW, acct('s', 'nameless', 'Other Checking', '1111', 'depository', '77.00', '2026-12-22T09:00:00Z')], { institutions: INST, today: '2026-12-24' }).bank, 4200.10);
same('7f no bank names at all: as before, by last 4', B.bankTotal([CHECKING_OLD, CHECKING_NEW], { today: '2026-12-24' }).bank, 4200.10);
check('7g no account has a saved balance: no row at all', total([NO_BAL]) === null && B.bankTotal([], {}) === null && B.bankTotal(null) === null);
check('7h an account with no last 4 is told apart by its name', total([acct('m1', 'north2', 'Alpha', null, 'depository', '1.00', '2026-12-23T09:00:00Z'), acct('m2', 'north2', 'Beta', null, 'depository', '2.00', '2026-12-23T09:00:00Z')]).bank === 3);
same('7i a link saved as “Unknown Bank” has no bank: the same account on it and on its real bank is ONE account',
  B.bankTotal([acct('k1', 'north2', 'Sample Checking', '1111', 'depository', '10000.00', '2026-12-20T09:00:00Z'), acct('k2', 'unk', 'Sample Checking', '1111', 'depository', '9000.00', '2026-12-23T09:00:00Z')], { institutions: { north2: 'North Sample Bank', unk: 'Unknown Bank' }, today: '2026-12-24' }).bank, 9000);
same('7j one unrelated nameless link does NOT loosen the rule for the other accounts: the same last 4 at two banks stay two accounts',
  B.bankTotal([CHECKING_NEW, acct('s', 'south', 'Other Checking', '1111', 'depository', '77.00', '2026-12-23T09:00:00Z'), acct('u', 'nameless', 'Something', '9999', 'depository', null, '2026-12-23T09:00:00Z')], { institutions: INST, today: '2026-12-24' }).bank, 4277.10);
var TIE_A = acct('tie-a', 'north1', 'Sample Checking', '1111', 'depository', '100.00', '2026-12-23T09:00:00Z'); var TIE_B = acct('tie-b', 'north2', 'Sample Checking', '1111', 'depository', '200.00', '2026-12-23T09:00:00Z');
same('7k two copies saved at the very same moment: the same one wins whatever order the rows arrive in', [total([TIE_A, TIE_B]).bank, total([TIE_B, TIE_A]).bank], [200, 200]);

// ── 8. how old ──
same('8a newest and oldest date of what is counted', [T.as_of, T.oldest, T.oldest_days, T.today], ['2026-12-23', '2026-12-22', 2, '2026-12-24']);
same('8b an old copy that lost to a newer one does not make the total look old', total([CHECKING_OLD, CHECKING_NEW]).oldest, '2026-12-23');
same('8c an account not refreshed for weeks sets the oldest date', [total([CHECKING_OLD, SAVINGS]).oldest, total([CHECKING_OLD, SAVINGS]).oldest_days], ['2026-12-02', 22]);
same('8d a zero balance adds nothing, so its age is not counted', total([SAVINGS, acct('z', 'north2', 'Empty', '0009', 'depository', '0.00', '2026-06-01T09:00:00Z')]).oldest, '2026-12-23');
same('8e what is not counted never sets the date', total([SAVINGS, acct('i', 'brok1', 'Sample Brokerage', '6666', 'investment', '9.00', '2026-01-05T09:00:00Z'), GONE]).oldest, '2026-12-23');
same('8f no day given: the age is left open, not guessed', B.bankTotal([SAVINGS], { institutions: INST }).oldest_days, null);
check('8g four days is old, a weekend is not', B.BALANCE_OLD_DAYS === 4);
same('8h days are the Hub’s days (New York): a balance the bank sent at 9 in the evening is that day’s, not tomorrow’s', [B.easternDay('2026-12-25T02:00:00Z'), B.easternDay('2026-07-01T03:30:00Z'), B.easternDay('2026-12-24'), B.easternDay('nonsense'), B.easternDay(null)], ['2026-12-24', '2026-06-30', '2026-12-24', '', '']);
same('8i so a balance of late this evening reads “today”, never a date in the future', (function () { var t = total([acct('n', 'north2', 'N', '0010', 'depository', '5.00', '2026-12-25T02:00:00Z')]); return [t.oldest, t.oldest_days]; })(), ['2026-12-24', 0]);
same('8j a counted balance with no date can never pass as fresh: it is counted and said', (function () { var t = total([SAVINGS, acct('nd', 'north2', 'No Date', '0011', 'depository', '50.00', null)]); return [t.bank, t.undated, t.oldest]; })(), [10050.20, 1, '2026-12-23']);

// ── 9. which balances of a bank pull are saved ──
function pa(id, name, type, cur, avail, o) { return { account_id: id, name: name, official_name: null, type: type, balances: Object.assign({ current: cur, available: avail === undefined ? cur : avail }, o || {}) }; }
var onFile = [{ plaid_account_id: 'chk-new', type: 'depository', name: 'Sample Checking', current_balance: '4200.10', updated_at: '2026-12-23T09:00:00Z' }, { plaid_account_id: 'card-main', type: 'credit', name: 'Sample Gold Card', current_balance: '900.30', updated_at: '2026-12-22T09:00:00Z' },
  { plaid_account_id: 'inv', type: 'investment', name: 'Sample Brokerage ...6666', current_balance: '80000.00', updated_at: '2026-12-23T09:00:00Z' }, { plaid_account_id: 'inv-cash', type: 'depository', name: 'Sample Brokg Cash ...7777', current_balance: null, updated_at: '2026-12-16T09:00:00Z' },
  { plaid_account_id: 'empty', type: 'depository', name: 'Fresh Checking', current_balance: null, updated_at: '2026-12-24T11:00:00Z' }];
var NOW = '2026-12-24T12:00:00Z'; var SENT = '2026-12-24T08:30:00Z'; var ASKED = '2026-12-24T11:59:00Z';
same('9a a newer balance is saved with the time the bank delivered it, exactly as sent', B.balancesToSave([pa('chk-new', 'Sample Checking', 'depository', 3999.99, 3900)], onFile, SENT, NOW, ASKED), [{ plaid_account_id: 'chk-new', current_balance: 3999.99, available_balance: 3900, updated_at: '2026-12-24T08:30:00.000Z', guard: 'older' }]);
same('9b the bank did not say when it last delivered: nothing is saved', B.balancesToSave([pa('chk-new', 'Sample Checking', 'depository', 1)], onFile, null, NOW, ASKED), []);
same('9b2 …also when no “time asked” is handed in: a missing delivery time is never replaced by “now”', B.balancesToSave([pa('chk-new', 'Sample Checking', 'depository', 1)], onFile, null, NOW), []);
same('9b3 …and with no clock handed in at all: still nothing (a balance is never given a date the bank did not give)', [B.balancesToSave([pa('chk-new', 'Sample Checking', 'depository', 1)], onFile, null), B.balancesToSave([pa('chk-new', 'Sample Checking', 'depository', 1)], onFile, undefined), B.balancesToSave([pa('chk-new', 'Sample Checking', 'depository', 1)], onFile, '')], [[], [], []]);
same('9c nothing newer than what is on file: nothing is saved', B.balancesToSave([pa('chk-new', 'Sample Checking', 'depository', 1)], onFile, '2026-12-23T09:00:00Z', NOW, ASKED), []);
same('9d an older delivery never replaces a newer balance', B.balancesToSave([pa('chk-new', 'Sample Checking', 'depository', 1)], onFile, '2026-12-20T09:00:00Z', NOW, ASKED), []);
same('9e a delivery time in the future is not believed', B.balancesToSave([pa('chk-new', 'Sample Checking', 'depository', 1)], onFile, '2026-12-25T09:00:00Z', NOW), []);
same('9f a time that is not a time: nothing is saved', B.balancesToSave([pa('chk-new', 'Sample Checking', 'depository', 1)], onFile, 'soon', NOW, ASKED), []);
same('9g the bank sent no number: the saved balance stays', B.balancesToSave([pa('chk-new', 'Sample Checking', 'depository', null), { account_id: 'card-main', name: 'Sample Gold Card', type: 'credit' }, pa('inv', 'Sample Brokerage', 'investment', 'n/a')], onFile, SENT, NOW, ASKED), []);
same('9h an account the Hub does not hold on this link is not written', B.balancesToSave([pa('stranger', 'Somebody', 'depository', 5)], onFile, SENT, NOW, ASKED), []);
same('9i the cash side of a brokerage account gets no balance of its own; its investment account does', B.balancesToSave([pa('inv', 'Sample Brokerage ...6666', 'investment', 80500, 1600), pa('inv-cash', 'Sample Brokg Cash ...7777', 'depository', 1600)], onFile, SENT, NOW, ASKED).map(function (r) { return r.plaid_account_id; }), ['inv']);
same('9j an account with no balance on file gets one, even when its row is newer than the delivery', B.balancesToSave([pa('empty', 'Fresh Checking', 'depository', 12.5)], onFile, SENT, NOW, ASKED).map(function (r) { return [r.plaid_account_id, r.current_balance, r.updated_at, r.guard]; }), [['empty', 12.5, '2026-12-24T08:30:00.000Z', 'empty']]);
same('9k the bank sent no available amount: it is saved as empty, not as zero', B.balancesToSave([pa('card-main', 'Sample Gold Card', 'credit', 950, null)], onFile, SENT, NOW, ASKED)[0].available_balance, null);
check('9l the list given is never changed', JSON.stringify(onFile[0]) === '{"plaid_account_id":"chk-new","type":"depository","name":"Sample Checking","current_balance":"4200.10","updated_at":"2026-12-23T09:00:00Z"}');
same('9m the pull did NOT bring the investment account (a bank may leave it out): the emptied cash side still gets no balance, because the Hub holds the investment account on this link', B.balancesToSave([pa('inv-cash', 'Sample Brokg Cash ...7777', 'depository', 1600)], onFile, SENT, NOW, ASKED), []);
same('9n …and with no investment account anywhere, an EMPTY cash side still stays empty (two were emptied on purpose)', B.balancesToSave([pa('inv-cash', 'Sample Brokg Cash ...7777', 'depository', 1600)], [{ plaid_account_id: 'inv-cash', type: 'depository', name: 'Sample Brokg Cash ...7777', current_balance: null, updated_at: '2026-12-16T09:00:00Z' }], SENT, NOW, ASKED), []);
same('9o the pull names it differently, the Hub’s own row says brokerage cash: still not written', B.balancesToSave([pa('inv-cash', 'Cash Account', 'depository', 1600)], onFile, SENT, NOW, ASKED), []);
same('9p an account of that name with a balance on file, at a bank with no investment account, is an ordinary account and is refreshed', B.balancesToSave([pa('solo', 'Sample Brokg Cash', 'depository', 70)], [{ plaid_account_id: 'solo', type: 'depository', name: 'Sample Brokg Cash', current_balance: '60.00', updated_at: '2026-12-20T09:00:00Z' }], SENT, NOW, ASKED).map(function (r) { return r.current_balance; }), [70]);
same('9q a balance in another currency is not saved (it would be read as US dollars)', B.balancesToSave([pa('empty', 'Fresh Checking', 'depository', 40000, 40000, { iso_currency_code: 'CAD' }), pa('chk-new', 'Sample Checking', 'depository', 5, 5, { unofficial_currency_code: 'BTC', iso_currency_code: null })], onFile, SENT, NOW, ASKED), []);
same('9r US dollars said out loud are saved', B.balancesToSave([pa('chk-new', 'Sample Checking', 'depository', 5, 5, { iso_currency_code: 'usd' })], onFile, SENT, NOW, ASKED).length, 1);
same('9s the bank delivered AGAIN after the balances were asked for: nothing is saved this time, so an older balance never gets a newer date', B.balancesToSave([pa('chk-new', 'Sample Checking', 'depository', 3999.99)], onFile, '2026-12-24T11:59:30Z', NOW, ASKED), []);
same('9t a time asked that is not a time: nothing is saved', B.balancesToSave([pa('chk-new', 'Sample Checking', 'depository', 3999.99)], onFile, SENT, NOW, 'whenever'), []);
same('9u a balance on file with no date is replaced, and the write is told to check that', B.balancesToSave([pa('nd', 'No Date', 'depository', 9)], [{ plaid_account_id: 'nd', type: 'depository', name: 'No Date', current_balance: '8.00', updated_at: null }], SENT, NOW, ASKED).map(function (r) { return r.guard; }), ['undated']);

// ── 10. the database helpers, on a stand-in database ──
function fakeDb(tables, log, fail, afterSelect) {
  function hit(r, f) { var v = r[f[1]]; if (f[0] === 'eq') { return v === f[2]; } if (f[0] === 'in') { return f[2].indexOf(v) >= 0; } if (f[0] === 'is') { return f[2] === null ? (v === null || v === undefined) : v === f[2]; } if (f[0] === 'lt') { return v !== null && v !== undefined && Date.parse(v) < Date.parse(f[2]); } return false; }
  function run(q) {
    log.push(q);
    if (fail && fail[q.t + ':' + q.op] === 'throw') { throw new Error('down'); }
    if (fail && fail[q.t + ':' + q.op]) { return { data: null, error: { message: fail[q.t + ':' + q.op] === true ? 'refused' : fail[q.t + ':' + q.op] } }; }
    if (fail && fail.noColumn && q.op === 'select' && q.cols.indexOf(fail.noColumn) >= 0) { return { data: null, error: { code: '42703', message: 'column plaid_accounts.' + fail.noColumn + ' does not exist' } }; }
    var rows = (tables[q.t] || []).filter(function (r) { return q.filters.every(function (f) { return hit(r, f); }); });
    if (q.op === 'update') { rows.forEach(function (r) { Object.assign(r, q.patch); }); return { data: rows.map(function (r) { return { plaid_account_id: r.plaid_account_id }; }), error: null }; }
    var out = { data: rows.map(function (r) { return Object.assign({}, r); }), error: null };
    if (afterSelect) { afterSelect(q); }
    return out;
  }
  return { from: function (t) {
    var q = { t: t, op: 'select', cols: '', patch: null, filters: [], returning: null };
    var api = { select: function (c) { if (q.op === 'update') { q.returning = c; } else { q.cols = c; } return api; }, update: function (p) { q.op = 'update'; q.patch = p; return api; },
      eq: function (k, v) { q.filters.push(['eq', k, v]); return api; }, in: function (k, v) { q.filters.push(['in', k, v]); return api; }, is: function (k, v) { q.filters.push(['is', k, v]); return api; }, lt: function (k, v) { q.filters.push(['lt', k, v]); return api; },
      then: function (ok, bad) { try { return Promise.resolve(run(q)).then(ok, bad); } catch (e) { return Promise.reject(e).then(ok, bad); } } };
    return api;
  } };
}
function companyRows() { return ALL.map(function (a) { return Object.assign({ wave_business_id: 'CO-1' }, a); }).concat([Object.assign({ wave_business_id: 'CO-2' }, acct('other-co', 'south', 'Another Company Checking', '7001', 'depository', '999999.00', '2026-12-23T09:00:00Z'))]); }
function connRows(o) { return Object.keys(INST).map(function (k) { return { id: k, institution_name: INST[k], status: (o && o[k]) || 'active' }; }); }
function hide(ids) { return function (rows) { return rows.filter(function (a) { return !ids[a.plaid_account_id]; }); }; }

(async function () {
  var log = []; var db = fakeDb({ plaid_accounts: companyRows(), bank_connections: connRows() }, log);
  var got = await S.readBankTotal(db, 'CO-1', { today: '2026-12-24' });
  same('10a the helper returns the same total as the rule, for this company only', [got.total, got.bank, got.cards, got.investments, got.private_hidden], [13200.00, 14200.30, 1000.30, 80000.00, 0]);
  check('10b it reads the accounts of that company only, with what the rule needs', log[0].t === 'plaid_accounts' && JSON.stringify(log[0].filters) === '[["eq","wave_business_id","CO-1"]]' && /\btype\b/.test(log[0].cols) && /\bconnection_id\b/.test(log[0].cols) && /\bupdated_at\b/.test(log[0].cols) && /\bexcluded_wave_business_id\b/.test(log[0].cols));
  check('10c bank names are asked for the links of this company only', log[1].t === 'bank_connections' && log[1].filters[0][0] === 'in' && log[1].filters[0][2].indexOf('south') >= 0 && log[1].filters[0][2].length === 5);
  var lim = await S.readBankTotal(fakeDb({ plaid_accounts: companyRows(), bank_connections: connRows() }, []), 'CO-1', { today: '2026-12-24', keep: hide({ sav: true, 'card-main': true }) });
  same('10d a reader who may not see private accounts: they are out of the total and the list, and the answer says how many', [lim.bank, lim.private_hidden, lim.accounts.some(function (a) { return a.mask === '2222' || a.mask === '3333'; }), JSON.stringify(lim).indexOf('Sample Savings') < 0], [4200.10, 2, false, true]);
  same('10e with its main card hidden, the additional card is subtracted for that reader (never dropped silently)', lim.cards, 350.00);
  var threw = null; try { await S.readBankTotal(fakeDb({}, [], { 'plaid_accounts:select': true }), 'CO-1', {}); } catch (e) { threw = e; }
  check('10f the accounts cannot be read: it says so (the forecast then shows no balance row)', !!threw);
  var noInst = await S.readBankTotal(fakeDb({ plaid_accounts: companyRows() }, [], { 'bank_connections:select': true }), 'CO-1', { today: '2026-12-24' });
  same('10g the bank names cannot be read: still one total, by last 4', [noInst.bank, noInst.cards], [14200.30, 1000.30]);
  var noInst2 = await S.readBankTotal(fakeDb({ plaid_accounts: companyRows() }, [], { 'bank_connections:select': 'throw' }), 'CO-1', { today: '2026-12-24' });
  check('10h the bank names read breaks: still one total', noInst2.bank === 14200.30);
  var twoLinks = companyRows().concat([Object.assign({ wave_business_id: 'CO-1' }, acct('sav-b', 'north1', 'Sample Savings', '2222', 'depository', '9000.00', '2026-12-10T09:00:00Z'))]);
  var lim2 = await S.readBankTotal(fakeDb({ plaid_accounts: twoLinks, bank_connections: connRows() }, []), 'CO-1', { today: '2026-12-24', keep: hide({ sav: true, 'sav-b': true, inv: true }) });
  same('10h2 a private account held by two bank links is ONE account left out, and a hidden investment account is not counted as left out (it was never in the total)', lim2.private_hidden, 1);
  same('10h3 with the investment account hidden from this reader, its cash side still is not bank money for them', [lim2.bank, lim2.brokerage_cash], [4200.10, 1500]);
  var lim3 = await S.readBankTotal(fakeDb({ plaid_accounts: companyRows(), bank_connections: connRows() }, []), 'CO-1', { today: '2026-12-24', keep: hide({ 'card-main': true, 'card-extra': true, 'inv-cash': true }) });
  same('10h4 hidden: a main card, its additional card and the cash side of the investment account. Only the main card was in the total, so ONE account is left out', [lim3.private_hidden, lim3.cards], [1, 100]);
  var lim4 = await S.readBankTotal(fakeDb({ plaid_accounts: companyRows(), bank_connections: connRows() }, []), 'CO-1', { today: '2026-12-24', keep: hide({ 'chk-new': true }) });
  same('10h5 one copy of an account is hidden, the reader still sees it through its other bank link: it is in their total (with that copy’s balance) and is not “left out”', [lim4.private_hidden, lim4.bank], [0, 15000.20]);
  check('10i a company with no accounts: no row', (await S.readBankTotal(fakeDb({ plaid_accounts: companyRows(), bank_connections: connRows() }, []), 'CO-9', {})) === null);
  var withGone = companyRows().concat([Object.assign({ wave_business_id: 'CO-1' }, GONE)]);
  var g1 = await S.readBankTotal(fakeDb({ plaid_accounts: withGone, bank_connections: connRows({ north1: 'archived' }) }, []), 'CO-1', { today: '2026-12-24' });
  same('10j an account removed from the company in Bank accounts is read, shown apart and not counted', [g1.bank, g1.removed, g1.total], [14200.30, 110000, 13200]);
  var g2 = await S.readBankTotal(fakeDb({ plaid_accounts: [Object.assign({ wave_business_id: 'CO-1' }, CHECKING_OLD)], bank_connections: connRows({ north1: 'archived' }) }, []), 'CO-1', { today: '2026-12-24' });
  same('10k a balance whose only copy sits on a deleted bank link still counts, and the list says it will not update', [g2.bank, g2.accounts[0].link_removed], [5000, true]);
  // gap hunt before the release (24 Dec): the older copy of a removed account
  var unlinkedNow = Object.assign({}, CHECKING_NEW, { wave_business_id: 'CO-1', excluded_wave_business_id: 'CO-1' });
  var olderCopy = Object.assign({ wave_business_id: 'CO-1' }, CHECKING_OLD);
  var g4 = await S.readBankTotal(fakeDb({ plaid_accounts: [unlinkedNow, olderCopy], bank_connections: connRows({ north1: 'archived' }) }, []), 'CO-1', { today: '2026-12-24' });
  same('10k2 an account unlinked from the company on its newest link does not come back through an older copy on a deleted link: shown as removed, not counted, once', [g4.bank, g4.removed, g4.accounts.length, g4.accounts[0].kind, g4.private_hidden], [0, 4200.10, 1, 'removed', 0]);
  var g5 = await S.readBankTotal(fakeDb({ plaid_accounts: [unlinkedNow, olderCopy], bank_connections: connRows() }, []), 'CO-1', { today: '2026-12-24' });
  same('10k3 the older copy sits on a link that still works: it was not unlinked there, so it still counts, as before', [g5.bank, g5.removed], [5000, 0]);
  var g6 = await S.readBankTotal(fakeDb({ plaid_accounts: [Object.assign({ wave_business_id: 'CO-1' }, CHECKING_OLD), Object.assign({ wave_business_id: 'CO-1' }, CHECKING_NEW)], bank_connections: [{ id: 'north1', institution_name: 'Chase', status: 'active' }, { id: 'north2', institution_name: 'JPMorgan Chase', status: 'active' }] }, []), 'CO-1', { today: '2026-12-24' });
  same('10k4 one bank written two ways on two links is one bank: the account counts once', [g6.bank, g6.accounts.length], [4200.10, 1]);
  var oldLog = []; var g3 = await S.readBankTotal(fakeDb({ plaid_accounts: companyRows(), bank_connections: connRows() }, oldLog, { noColumn: 'excluded_wave_business_id' }), 'CO-1', { today: '2026-12-24' });
  check('10l a database from before “Unlink from company”: read again without that column, same total', g3.total === 13200 && oldLog.filter(function (q) { return q.t === 'plaid_accounts'; }).length === 2);

  // the bank money as one reader may see it: what the forecast calls
  var scopeLimited = { all: false, hidden: { sav: true, 'card-main': true } };
  function dbNow() { return fakeDb({ plaid_accounts: companyRows().concat([Object.assign({ wave_business_id: 'CO-1' }, acct('pay', 'north2', 'Sample Payroll Checking', '6001', 'depository', '2500.00', '2026-12-23T09:00:00Z'))]), bank_connections: connRows() }, []); }
  var asked = []; var r1 = await S.bankMoneyForReader(dbNow(), 'CO-1', 'user-7', { today: '2026-12-24', privateScope: function (d, u) { asked.push(u); return Promise.resolve(scopeLimited); }, dropPrivate: PRIV.dropPrivate });
  same('10m for a reader who may not see private accounts, the Hub’s own filter is applied: they are in no number and no list', [r1.bank, r1.cards, r1.private_hidden, JSON.stringify(r1).indexOf('Sample Savings') < 0, JSON.stringify(r1).indexOf('"2222"') < 0, asked], [6700.10, 350, 2, true, true, ['user-7']]);
  var r2 = await S.bankMoneyForReader(dbNow(), 'CO-1', 'user-1', { today: '2026-12-24', privateScope: function () { return Promise.resolve({ all: true, hidden: {} }); }, dropPrivate: PRIV.dropPrivate });
  same('10n a reader who may see everything gets everything', [r2.bank, r2.cards, r2.private_hidden], [16700.30, 1000.30, 0]);
  var r3 = await S.bankMoneyForReader(dbNow(), 'CO-1', 'user-7', { today: '2026-12-24', privateScope: function () { return Promise.resolve({ all: true, hidden: {} }); }, dropPrivate: PRIV.dropPrivate, hidePayrollNames: true });
  same('10o a reader who may not see payroll: a bank account named payroll is out of the number and the list, and counted as left out', [r3.bank, r3.private_hidden, JSON.stringify(r3).indexOf('Payroll') < 0], [14200.30, 1, true]);
  var dbW = fakeDb({ plaid_accounts: companyRows().concat([Object.assign({ wave_business_id: 'CO-1' }, acct('wg', 'north2', 'Sample Wages Account', '6002', 'depository', '300.00', '2026-12-23T09:00:00Z'))]), bank_connections: connRows() }, []);
  var r3w = await S.bankMoneyForReader(dbW, 'CO-1', 'user-7', { today: '2026-12-24', privateScope: function () { return Promise.resolve({ all: true, hidden: {} }); }, dropPrivate: PRIV.dropPrivate, hidePayrollNames: true });
  same('10o2 …and so is an account named wages', [r3w.bank, r3w.private_hidden, JSON.stringify(r3w).indexOf('Wages') < 0], [14200.30, 1, true]);
  async function mustThrow(o) { try { await S.bankMoneyForReader(dbNow(), 'CO-1', 'user-7', o); return false; } catch (e) { return true; } }
  check('10p the private check answers with an error: no bank money at all (never a total that may hold what the reader may not see)', await mustThrow({ privateScope: function () { return Promise.resolve({ error: 'Could not check private accounts' }); }, dropPrivate: PRIV.dropPrivate }));
  check('10q the private check is missing, or answers nothing, or breaks: no bank money at all', (await mustThrow({ dropPrivate: PRIV.dropPrivate })) && (await mustThrow({ privateScope: function () { return Promise.resolve(null); }, dropPrivate: PRIV.dropPrivate })) && (await mustThrow({ privateScope: function () { return Promise.resolve(scopeLimited); } })) && (await mustThrow({ privateScope: function () { throw new Error('down'); }, dropPrivate: PRIV.dropPrivate })));

  // saving the balances of a pull
  function linkRows() { return { plaid_accounts: [
    { plaid_account_id: 'chk-new', connection_id: 'north2', type: 'depository', current_balance: '4200.10', available_balance: '4200.10', updated_at: '2026-12-23T09:00:00Z', name: 'Sample Checking', official_name: null, wave_business_id: 'CO-1', is_private: false },
    { plaid_account_id: 'sav', connection_id: 'north2', type: 'depository', current_balance: '10000.20', available_balance: '10000.20', updated_at: '2026-12-24T09:00:00Z', name: 'Sample Savings', official_name: null, wave_business_id: 'CO-1', is_private: true },
    { plaid_account_id: 'new-acct', connection_id: 'north2', type: 'depository', current_balance: null, available_balance: null, updated_at: '2026-12-24T11:00:00Z', name: 'Fresh Checking', official_name: null, wave_business_id: 'CO-1', is_private: false },
    { plaid_account_id: 'chk-old', connection_id: 'north1', type: 'depository', current_balance: '5000.00', available_balance: '5000.00', updated_at: '2026-12-02T16:00:00Z', name: 'Sample Checking', official_name: null, wave_business_id: 'CO-1', is_private: false }] }; }
  var t2 = linkRows(); var log2 = []; var db2 = fakeDb(t2, log2);
  var pulled = [pa('chk-new', 'Sample Checking', 'depository', 4100.5, 4000), pa('sav', 'Sample Savings', 'depository', 10000.2), pa('new-acct', 'Fresh Checking', 'depository', 77), pa('chk-old', 'Sample Checking', 'depository', 1)];
  var res = await S.saveBankBalances(db2, 'north2', pulled, SENT, NOW, ASKED);
  same('10r the newer balance and the missing balance are saved', [res.saved, res.error], [2, null]);
  same('10s the saved row holds the new balance and the bank’s delivery time', [t2.plaid_accounts[0].current_balance, t2.plaid_accounts[0].available_balance, t2.plaid_accounts[0].updated_at, t2.plaid_accounts[2].current_balance], [4100.5, 4000, '2026-12-24T08:30:00.000Z', 77]);
  check('10t nothing else of that row is touched: name, company and private mark stay', t2.plaid_accounts[0].name === 'Sample Checking' && t2.plaid_accounts[0].wave_business_id === 'CO-1' && t2.plaid_accounts[0].is_private === false);
  check('10u a balance that is already as new stays, and another link’s row is never written', t2.plaid_accounts[1].current_balance === '10000.20' && t2.plaid_accounts[3].current_balance === '5000.00' && t2.plaid_accounts[3].updated_at === '2026-12-02T16:00:00Z');
  var ups = log2.filter(function (q) { return q.op === 'update'; });
  check('10v every write names the account AND this link, repeats its own condition, and writes only the balance and its date', ups.length === 2 &&
    JSON.stringify(ups[0].filters) === '[["eq","plaid_account_id","chk-new"],["eq","connection_id","north2"],["lt","updated_at","2026-12-24T08:30:00.000Z"]]' &&
    JSON.stringify(ups[1].filters) === '[["eq","plaid_account_id","new-acct"],["eq","connection_id","north2"],["is","current_balance",null]]' &&
    ups.every(function (u) { return JSON.stringify(Object.keys(u.patch).sort()) === '["available_balance","current_balance","updated_at"]' && u.returning === 'plaid_account_id'; }));
  check('10w it reads only this link’s rows first', log2[0].op === 'select' && JSON.stringify(log2[0].filters) === '[["eq","connection_id","north2"]]');
  // two pulls at once: another pull saves a newer balance between this pull's read and its write
  var t7 = linkRows(); var once = false;
  var db7 = fakeDb(t7, [], null, function (q) { if (!once && q.t === 'plaid_accounts') { once = true; t7.plaid_accounts[0].current_balance = '4500.00'; t7.plaid_accounts[0].updated_at = '2026-12-24T10:00:00.000Z'; t7.plaid_accounts[2].current_balance = '80.00'; } });
  var res7 = await S.saveBankBalances(db7, 'north2', pulled, SENT, NOW, ASKED);
  same('10x two pulls at once: the older one writes NOTHING over the newer balance, and does not claim it saved', [res7.saved, res7.error, t7.plaid_accounts[0].current_balance, t7.plaid_accounts[0].updated_at, t7.plaid_accounts[2].current_balance], [0, null, '4500.00', '2026-12-24T10:00:00.000Z', '80.00']);
  var log3 = []; var r3b = await S.saveBankBalances(fakeDb(linkRows(), log3), 'north2', [pa('chk-new', 'Sample Checking', 'depository', 1)], null, NOW, ASKED);
  check('10y no delivery time: the database is not even asked', r3b.saved === 0 && log3.length === 0);
  var r4 = await S.saveBankBalances(fakeDb(linkRows(), [], { 'plaid_accounts:select': true }), 'north2', [pa('chk-new', 'Sample Checking', 'depository', 1)], SENT, NOW, ASKED);
  same('10z the rows cannot be read: nothing is written, and it says so', [r4.saved, r4.error], [0, 'read']);
  var r5 = await S.saveBankBalances(fakeDb(linkRows(), [], { 'plaid_accounts:select': 'throw' }), 'north2', [pa('chk-new', 'Sample Checking', 'depository', 1)], SENT, NOW, ASKED);
  same('10za the database breaks: the pull is never stopped by it', [r5.saved, r5.error], [0, 'failed']);
  var t6 = linkRows();
  var r6 = await S.saveBankBalances(fakeDb(t6, [], { 'plaid_accounts:update': true }), 'north2', [pa('chk-new', 'Sample Checking', 'depository', 1)], SENT, NOW, ASKED);
  same('10zb a refused write is reported and counts as not saved', [r6.saved, r6.error, t6.plaid_accounts[0].current_balance], [0, 'write', '4200.10']);
  check('10zc no link or no accounts: nothing happens', (await S.saveBankBalances(db2, null, [pa('chk-new', 'x', 'depository', 1)], SENT, NOW, ASKED)).saved === 0 && (await S.saveBankBalances(db2, 'north2', [], SENT, NOW, ASKED)).saved === 0);
  var t8 = linkRows(); var r8 = await S.saveBankBalances(fakeDb(t8, []), 'north2', pulled, '2026-12-24T11:59:30Z', NOW, ASKED);
  same('10zd the bank delivered again after the balances were asked for: nothing is written this time', [r8.saved, t8.plaid_accounts[0].current_balance, t8.plaid_accounts[2].current_balance], [0, '4200.10', null]);

  // ── 11. the screen ──
  var buckets = { 'L1-30': { running: -200 }, 'D0-30': { running: 300.5 }, 'D31-60': { running: -20000 } };
  var order = ['L1-30', 'D0-30', 'D31-60'];
  function row(bb, o) { return RS.renderToStaticMarkup(React.createElement('table', null, React.createElement('tbody', null, React.createElement(V.ProjectedBalanceRow, Object.assign({ bankBalance: bb, buckets: buckets, bucketOrder: order, today: '2026-12-24', open: false, onToggle: function () {} }, o || {}))))); }
  function text(html) { return html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim(); }
  var withPrivate = Object.assign({}, T, { private_hidden: 0 });
  var r = text(row(withPrivate));
  check('11a the row says how the bank money is made up', r.indexOf('bank $14,200.30 − cards $1,000.30') >= 0 && r.indexOf('= $13,200.00 + position') >= 0, r);
  check('11b it says how old the oldest balance is', r.indexOf('oldest balance: 22 Dec, 2 days old') >= 0, r);
  check('11c investments are shown as not counted', r.indexOf('investments $80,000.00: not counted') >= 0, r);
  check('11d each window is the bank money plus the running position', r.indexOf('$13,000.00') >= 0 && r.indexOf('$13,500.50') >= 0 && r.indexOf('−$6,800.00') >= 0, r);
  check('11e a button opens the accounts', r.indexOf('See the accounts') >= 0 && text(row(withPrivate, { open: true })).indexOf('Hide the accounts') >= 0);
  var oldTot = total([CHECKING_OLD, SAVINGS]);
  check('11f a balance that is 22 days old is written in dark red, bold', /color:#7f1d1d;font-weight:800[^>]*>oldest balance: 2 Dec, 22 days old/.test(row(oldTot)), row(oldTot));
  check('11g a balance of two days ago is not', !/color:#7f1d1d;font-weight:800[^>]*>oldest balance/.test(row(withPrivate)));
  var noCards = text(row(total([SAVINGS])));
  check('11h no cards: one short line', noCards.indexOf('bank $10,000.20 + position') >= 0 && noCards.indexOf('cards') < 0, noCards);
  var credit = text(row(total([SAVINGS, acct('cr', 'cards', 'Sample Gold Card', '3333', 'credit', '-40.00', '2026-12-22T09:00:00Z')])));
  check('11h2 a card the bank owes us on is said as a credit and added, never shown as “− cards −$40”', credit.indexOf('bank $10,000.20 + card credit $40.00') >= 0 && credit.indexOf('= $10,040.20 + position') >= 0 && credit.indexOf('− cards') < 0, credit);
  var legacy = text(row({ total: 500, as_of: '2026-12-16', accounts: [] }));
  check('11i an answer from before this build (total only) reads as it did, with no button and no crash', legacy.indexOf('bank $500.00 (as of 2026-12-16) + position') >= 0 && legacy.indexOf('See the accounts') < 0 && legacy.indexOf('$300.00') >= 0, legacy);
  check('11j no bank money: no row', row(null) === '<table><tbody></tbody></table>');
  check('11k accounts left out for this reader: the row says so', text(row(Object.assign({}, T, { private_hidden: 2 }))).indexOf('2 accounts you may not see are not included') >= 0);
  check('11l a window with no figures still shows the bank money', text(RS.renderToStaticMarkup(React.createElement('table', null, React.createElement('tbody', null, React.createElement(V.ProjectedBalanceRow, { bankBalance: withPrivate, buckets: {}, bucketOrder: ['D0-30'], today: '2026-12-24' }))))).indexOf('$13,200.00') >= 0);
  check('11l2 a counted balance with no date is said in red', /color:#7f1d1d;font-weight:800[^>]*>1 balance has no date/.test(row(total([SAVINGS, acct('nd', 'north2', 'No Date', '0011', 'depository', '50.00', null)]))));
  check('11l3 the ages are counted from the server’s day, not from a day the screen was handed', text(row(Object.assign({}, oldTot), { today: '2020-01-01' })).indexOf('oldest balance: 2 Dec, 22 days old') >= 0);

  function panel(bb) { return RS.renderToStaticMarkup(React.createElement(V.BankMoneyPanel, { bankBalance: bb, today: '2026-12-24', onClose: function () {} })); }
  var p = text(panel(Object.assign({}, T, { private_hidden: 1 })));
  check('11m the list: bank accounts, owed on cards, bank less cards', p.indexOf('Bank accounts $14,200.30') >= 0 && p.indexOf('Owed on cards −$1,000.30') >= 0 && p.indexOf('Bank, less cards $13,200.00') >= 0, p);
  check('11n each account with its last 4, its balance and the day of that balance', p.indexOf('••1111 · Sample Checking balance of 23 Dec, 1 day old $4,200.10') >= 0 && p.indexOf('••3333 · Sample Gold Card® balance of 22 Dec, 2 days old $900.30') >= 0, p);
  check('11o what is not counted is under its own heading, each with its reason', p.indexOf('Shown, not counted') >= 0 && p.indexOf('Investments $80,000.00') >= 0 && p.indexOf('Cash of an investment account: already inside it $1,500.00') >= 0 && p.indexOf('Additional card: already inside its main card $250.00') >= 0, p);
  check('11p accounts with no saved balance are named', p.indexOf('1 account has no saved balance and is not counted: ••8888') >= 0, p);
  check('11q accounts left out for this reader are said', p.indexOf('1 account you may not see is not included.') >= 0, p);
  var cashP = text(panel(total([SAVINGS, acct('coh', 'north2', 'Cash on Hand', 'CASH', 'cash', '20.00', '2026-12-23T09:00:00Z'), acct('coh2', 'south', 'Petty Cash', 'CASH', 'cash', null, '2026-12-23T09:00:00Z')])));
  check('11q2 an account with no last 4 (cash on hand) goes by its name, never as “••CASH”', cashP.indexOf('••CASH') < 0 && cashP.indexOf('Cash on Hand balance of 23 Dec') >= 0 && cashP.indexOf('is not counted: Petty Cash') >= 0 && V.accountLabel({ mask: '1234', name: 'X' }) === '••1234' && V.accountLabel({}) === 'no number', cashP);
  check('11r "Shown, not counted" comes after the total line', p.indexOf('Bank, less cards') < p.indexOf('Shown, not counted'));
  check('11s the list does not open on an answer from before this build', panel({ total: 500, as_of: '2026-12-16' }) === '' && panel(null) === '');
  check('11t a company with only bank accounts: no cards line, no "not counted" heading', (function () { var x = text(panel(total([SAVINGS]))); return x.indexOf('Owed on cards') < 0 && x.indexOf('Shown, not counted') < 0 && x.indexOf('Bank, less cards $10,000.20') >= 0; })());
  same('11u days', [V.shortDay('2026-12-02', '2026-12-24'), V.shortDay('2025-12-02T10:00:00Z', '2026-12-24'), V.shortDay('', '2026-12-24'), V.daysOld('2026-12-02', '2026-12-24'), V.daysOld('2026-12-30', '2026-12-24'), V.daysOld('x', '2026-12-24')], ['2 Dec', '2 Dec 2025', '', 22, 0, null]);
  var goneP = text(panel(total([SAVINGS, GONE])));
  check('11u2 an account removed from the company is listed under “Shown, not counted” with its reason, after the total', goneP.indexOf('Removed from this company in Bank accounts $110,000.00') > goneP.indexOf('Bank, less cards $10,000.20') && goneP.indexOf('••4321 · Sample Money Market') >= 0, goneP);
  check('11u3 a balance on a deleted bank link says it will not update', text(panel(total([CHECKING_OLD, SAVINGS], { deadLinks: { north1: true } }))).indexOf('Its bank link was removed: this balance will not update.') >= 0);
  var src = R('src/components/ProjectedBalance.jsx');
  var DARK = { '#0f172a': 1, '#1d4ed8': 1, '#334155': 1, '#475569': 1, '#64748b': 1, '#7f1d1d': 1, '#1e3a8a': 1 };
  var textColours = (src.match(/[^a-zA-Z]color: (?:[a-zA-Z0-9 ?]+ )?'#[0-9a-f]{6}'(?: : '#[0-9a-f]{6}')?/g) || []).join(' ').match(/#[0-9a-f]{6}/g) || [];
  check('11v every text colour in the new screen part is a dark one (never near-white on a white box)', textColours.length >= 12 && textColours.every(function (c) { return DARK[c]; }), textColours.filter(function (c) { return !DARK[c]; }));
  check('11w no text colour is left to a skin-painted class', !/text-(slate|gray|zinc|blue|sky|red|green|emerald|amber|white)-?\d*\b/.test(src) && !/bg-[a-z]+-50\b/.test(src));

  // ── 12. where it is wired in ──
  var bills = R('src/app/api/accounting/bills/route.js');
  var fStart = bills.indexOf("if (action === 'forecast') {"); var fEnd = bills.indexOf("if (action === 'period_stats') {");
  var fc = bills.substring(fStart, fEnd);
  check('12a the forecast takes the bank money from the one call that filters for the reader, handing in the Hub’s own private-accounts check', fStart > 0 && fEnd > fStart &&
    fc.indexOf("balF = await bankMoneyForReader(db, US_WAVE_BUSINESS_ID, userId, { today: todayET(), privateScope: privateScope, dropPrivate: dropPrivate, hidePayrollNames: !(payZD && payZD.canSeeLines === true) });") > 0);
  check('12b the old adding of every balance is gone from the forecast, and nothing else there reads the accounts', fc.indexOf('byMask') < 0 && fc.indexOf('current_balance') < 0 && fc.indexOf("from('plaid_accounts')") < 0 && fc.split('balF = ').length === 4);
  check('12c the helper and the private-accounts check are imported in that route, from files that are not browser files', /import \{ bankMoneyForReader \} from '\.\.\/\.\.\/\.\.\/\.\.\/lib\/bank-total-server';/.test(bills) && /import \{ privateScope, dropPrivate, isPrivateRow \} from '\.\.\/\.\.\/\.\.\/\.\.\/lib\/private-accounts-server';/.test(bills) && /import \{ todayET \} from '\.\.\/\.\.\/\.\.\/\.\.\/lib\/et-time';/.test(bills) &&
    !/^\s*'use client'/.test(R('src/lib/bank-total-server.js')) && !/^\s*'use client'/.test(R('src/lib/bank-total.js')));
  check('12d the permission gates around it are as they were', /var okBal = false;\r?\n\s+if \(vis\.fin === true\) \{/.test(fc) && /financial_visibility_permissions'\)\.select\('can_view_bank_balances'\)/.test(fc) && /okBal = superIdsF\.indexOf\(authF\) >= 0;/.test(fc) && /okBal = !!\(gF\.data && gF\.data\.can_view_bank_balances === true\);/.test(fc) &&
    fc.split('okBal = ').length === 4 && /if \(okBal\) \{\r?\n\s+\/\/ v55\.83-AJR/.test(fc) && /catch \(eBal\) \{ balF = null; \}/.test(fc) && /fcPayload\.bank_balance = vis\.fin \? balF : null;/.test(fc));
  var pull = R('src/app/api/plaid/transactions/route.js');
  check('12e2 a balance that could not be saved is written in the log and in the answer, never swallowed', /console\.error\('\[plaid\/transactions\] the bank balances were not saved: '/.test(pull) && pull.indexOf('balances_error: balSave && balSave.error ? balSave.error : null') > 0 && pull.indexOf("catch (eBalSave) { balSave = { saved: 0, error: 'failed' }; }") > 0);
  check('12f the bank pull saves the balances it received, dated with the bank’s own last delivery, and says when it asked', /import \{ saveBankBalances \} from '\.\.\/\.\.\/\.\.\/\.\.\/lib\/bank-total-server';/.test(pull) &&
    pull.indexOf("saveBankBalances(supabase, conn.id, acctsFromPlaid, bankFresh && bankFresh.last_update ? bankFresh.last_update : null, new Date().toISOString(), balFetchedAt)") > 0);
  check('12f2 “when it asked” is taken before the first page is asked for', pull.indexOf('var balFetchedAt = new Date().toISOString();') > 0 && pull.indexOf('var balFetchedAt = new Date().toISOString();') < pull.indexOf("fetch(base + '/transactions/get'") && pull.split('balFetchedAt').length === 3);
  check('12g it runs after the account names are saved and after the bank said when it last delivered, and a failure never stops the pull', pull.indexOf('saveBankBalances(supabase') > pull.indexOf("upsert(paRows, { onConflict: 'plaid_account_id' })") && pull.indexOf('saveBankBalances(supabase') > pull.indexOf('bankFresh = bankFreshness(') && /try \{ balSave = await saveBankBalances\(/.test(pull) && /catch \(eBalSave\) \{ balSave = \{ saved: 0, error: .failed. \}; \}/.test(pull));
  check('12h the names upsert still carries no balance and no company (it must not overwrite either)', /return \{ connection_id: conn\.id, \.\.\.\(bankOnly \? \{ wave_business_id: conn\.wave_business_id, is_private: true \} : \{\}\), plaid_account_id: a\.account_id, name: a\.name \|\| null, official_name: a\.official_name \|\| null, mask: a\.mask \|\| null, type: a\.type \|\| null, subtype: a\.subtype \|\| null \};/.test(pull));
  var home = R('src/components/BooksHomeTab.jsx');
  check('12i Books Home shows the row and the list from the new screen part, and imports both', /import \{ ProjectedBalanceRow, BankMoneyPanel \} from '\.\/ProjectedBalance';/.test(home) && /<ProjectedBalanceRow bankBalance=\{fc\.bank_balance\}/.test(home) && /<BankMoneyPanel bankBalance=\{fc\.bank_balance\}/.test(home));
  check('12j the row is still only for people who may see the bank balance and the position', /\{fc\.bank_balance && seeInsight && <ProjectedBalanceRow /.test(home) && /\{fc\.bank_balance && seeInsight && bankOpen && <BankMoneyPanel /.test(home));
  var firstReturn = home.indexOf('\n  return ', home.indexOf('export default function BooksHomeTab'));
  check('12k the open/closed switch of the list is declared with the other switches, before anything is drawn', home.indexOf('var bankOpen = sBk[0];') > 0 && home.indexOf('var bankOpen = sBk[0];') < firstReturn);
  var libs = R('src/lib/bank-total.js') + R('src/lib/bank-total-server.js');
  check('12l the two rule files are written the plain way the server files need: no backtick text, no arrow functions, no let or const', libs.indexOf('`') < 0 && !/=>/.test(libs) && !/\b(let|const)\s/.test(libs.replace(/\/\/.*$/gm, '')));
  var wn = R('src/components/WhatsNewWidget.jsx');
  var wnFrom = wn.indexOf('label: \'Projected balance: the bank money is counted once'); var wnEntry = wnFrom < 0 ? '' : wn.substring(wnFrom, wn.indexOf('\n  ] },', wnFrom));
  check('12m What’s New tells it in plain words, with no real amount and no account number in it', wnEntry.length > 400 && /less what is owed on the cards/.test(wnEntry) && /how old the oldest balance is/.test(wnEntry) && !/\$\s?\d/.test(wnEntry) && !/\b\d{4}\b/.test(wnEntry.replace(/last 4/g, '')) && wnEntry.indexOf('`') < 0);

  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})().catch(function (e) { console.log('  ✗ FAIL: the test itself broke: ' + (e && e.stack || e)); process.exit(1); });

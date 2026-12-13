// v55.83-AHC — KTC's Internal view of the Profit & Loss and Income & expenses (Max 12 Dec 2026):
//   "there still has to be that button that we can show with the internal P&L, which shows me the breakdown"
// and the rule (Max, 12 Dec 2026): "How did it work before? We're going to keep the same logic that we had before" — "KTC pays professional
// fees to RTM. RTM pays and manages these bills ... the breakdown ... gets subtracted from the professional fees that were actually
// submitted to RTM ... And anything in excess is left as professional fees. This is like a rule we've had forever."
// So the breakdown is KTC's bills marked "Paid via RTM", through Period Stats' own calculation (src/lib/paid-through-blocks.js
// buildPaidThroughBlocks + remainderRows — imported, never copied). RTM's own bank lines are not a source any more.
// Checks (made-up numbers and names only — the repository is public):
//   1. which KTC bank texts are sends to RTM: KTC's own ••4221 never; another consulting firm never
//   2. the sends KTC booked to Expenses (Wave lines, Hub books ledger): only those move; a loan stays; money back counts
//   3. the Internal view: sends out, bills paid via RTM into their categories (an account of the same name, else "<category> (paid via RTM)"),
//      the rest = Period Stats' "RTM — provisional Professional Fees"; net profit and total costs the same; remainder = sends − bills;
//      the same sums as Period Stats' rtmAdjust on the same inputs; which bill payments count (rtm / matched older ones; not voided, not an
//      advance, not a starting balance, not another company's, not a deleted bill); no bills → the plain note
//   4. who may see it: KTC only; the super admin, or "Tax pack: Internal view" with KTC + RTM; never an accountant; never from a role
//   5. the Tax pack route: Tax view unchanged; Internal view only when asked and allowed; refused (403) before anything is read;
//      RTM's bank lines are never read; RTM's proof-of-payment date counts
//   6. the lines behind every Internal view amount (P&L drill + Income & expenses lines) add up to it: KTC rows less the sends, bill rows =
//      the bills (date, vendor, bill number, amount, documents), RTM's Professional Fees line = the sends less the bills; no moves, no rules
//   7. the screens: the switch shows only when the server allows it; the Internal view says it is not for the tax return
//   node __tests__/test-v55-83-ahc-internal-pnl.js
var path = require('path'); var Module = require('module'); var fs = require('fs');
var root = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://placeholder.supabase.co'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key'; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'anon-key';
require(path.join(root, 'node_modules/sucrase/register'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 900))); }
function rd(rel) { return fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n'); }
console.log('KTC Internal view: KTC’s bills paid via RTM out of Professional fees (Period Stats’ rule)');

// the sign-in stub BEFORE anything imports it
var bvPath = path.join(root, 'src/lib/bank-visibility.js');
var stubPath = path.join(__dirname, '.ahc-bv-stub.js');
fs.writeFileSync(stubPath, 'function E(m,s){var e=new Error(m);e.status=s;return e;}\nmodule.exports = { BankVisibilityError: function(){}, identityFromBearerToken: function () { return Promise.reject(E("no",401)); }, rememberedRequestIdentity: function () { return null; },\n' +
  ' authorizeBankVisibility: function () { var w = global.__AHC_WHO; return Promise.resolve(Object.assign({ db: global.__AHC_DB, authUserId: "a", profileId: w.profileId || "p1" }, w)); } };\n');
var origResolve = Module._resolveFilename;
Module._resolveFilename = function () { var r = origResolve.apply(this, arguments); return r === bvPath ? stubPath : r; };

var L = require(path.join(root, 'src/lib/tax-pack-reports.js'));
var IE = require(path.join(root, 'src/lib/portal-income-expenses.js'));
var SP = require(path.join(root, 'src/lib/server-permissions.js'));
var PT = require(path.join(root, 'src/lib/paid-through-blocks.js'));
var PS = require(path.join(root, 'src/components/PeriodStatsTab.jsx'));
var US = require(path.join(root, 'src/lib/business-of.js')).US_WAVE_BUSINESS_ID;
var PH = require('./helpers/accounting-portal-source');
var React = require('react'); var RDS = require('react-dom/server');

// ---------- made-up books ----------
// KTC's Wave totals for 2025: Professional fees 3,000.00 paid − 100.00 back = 2,900.00; Freight 50.00
var waveTot = [
  { account_key: 'sales', account_name: 'Sales', account_group: 'Income', account_type: 'Income', debit_minor: 0, credit_minor: 1000000, lines: 10 },
  { account_key: 'prof', account_name: 'Professional Fees', account_group: 'Expense', account_type: 'Operating Expense', debit_minor: 300000, credit_minor: 10000, lines: 5 },
  { account_key: 'meals', account_name: 'Meals', account_group: 'Expense', account_type: 'Operating Expense', debit_minor: 20000, credit_minor: 0, lines: 1 },
  { account_key: 'freight', account_name: 'Freight', account_group: 'Expense', account_type: 'Operating Expense', debit_minor: 5000, credit_minor: 0, lines: 1 },
  { account_key: 'bank', account_name: 'Test Checking', account_group: 'Asset', account_type: 'Cash and Bank', debit_minor: 1010000, credit_minor: 355000, lines: 20 },
];
var rowN = 0;
function wl(txn, day, account, group, type, debit, credit, desc) { rowN++; return { month_start: day.substring(0, 8) + '01', source_row: rowN, posted_date: day, wave_transaction_id: txn, account_name: account, account_group: group, account_type: type, debit_minor: debit, credit_minor: credit, description: desc, other_accounts: '' }; }
function send(txn, day, amt, desc, toAccount, toGroup, toType) { return [wl(txn, day, 'Test Checking', 'Asset', 'Cash and Bank', 0, amt, desc), wl(txn, day, toAccount || 'Professional Fees', toGroup || 'Expense', toType || 'Operating Expense', amt, 0, desc)]; }
var waveLineRows = [].concat(
  send('T1', '2025-03-01', 150000, 'ONLINE TRANSFER TO RTM CAPITAL REF ...9909'),                 // to RTM: moves
  send('T2', '2025-04-01', 50000, 'WIRE TRANSFER TO CHK xxxx0233'),                               // to RTM: moves
  send('T3', '2025-05-01', 60000, 'ONLINE TRANSFER TO CONSULTING CO ...7788'),                    // another consulting firm: stays
  send('T4', '2025-06-01', 40000, 'ONLINE TRANSFER TO RTM CAPITAL xxxx4221'),                     // KTC's own account: stays
  send('T5', '2025-07-01', 30000, 'ONLINE TRANSFER TO ...1654', 'Loan to RTM', 'Asset', 'Loan'),  // to RTM, booked as a loan: stays
  [wl('T6', '2025-08-01', 'Test Checking', 'Asset', 'Cash and Bank', 10000, 0, 'ONLINE TRANSFER FROM ...9909'), wl('T6', '2025-08-01', 'Professional Fees', 'Expense', 'Operating Expense', 0, 10000, 'ONLINE TRANSFER FROM ...9909')], // money back
  send('T7', '2025-09-01', 20000, 'CARD PURCHASE CAFE', 'Meals'),
  send('T8', '2025-09-15', 5000, 'CARD PURCHASE TEST FREIGHT', 'Freight'),
  [wl('', '2025-10-01', 'Test Checking', 'Asset', 'Cash and Bank', 0, 5000, 'ONLINE TRANSFER TO ...9909')]); // no Wave transaction number
// KTC's bill categories, bills and bill payments (vendor_bills / vendor_bill_payments / expense_categories)
var cats = [{ key: 'prof', label: 'Professional Fees', kind: 'expense' }, { key: 'freight', label: 'Freight', kind: 'expense' }, { key: 'software', label: 'Software', kind: 'expense' },
  { key: 'inbound', label: 'Inbound freight', kind: 'cogs' }, { key: 'meals', label: 'Meals', kind: 'expense' }];
function bill(id, vendor, no, cat, extra) { return Object.assign({ id: id, vendor_name: vendor, bill_number: no, bill_date: '2025-01-15', category: cat, paid_via: 'RTM Capital', release_number: null, total_amount: 1000, record_status: 'active', wave_business_id: US, deleted_at: null }, extra || {}); }
var bills = [bill('b1', 'Test Freight Co', 'TF-1', 'freight', { release_number: 'R-1' }), bill('b2', 'Test Soft Co', 'TS-9', 'software'), bill('b3', 'Test Port Co', null, 'inbound'),
  bill('b4', 'Deleted Co', 'DL-1', 'software', { record_status: 'deleted' }), bill('b5', 'Elsewhere Co', 'EW-1', 'software', { wave_business_id: 'OTHER_BUSINESS' }),
  bill('b6', 'Voided Co', 'VD-1', 'software'), bill('b7', 'Other Paid Co', 'OP-1', 'software', { paid_via: 'Other Paid Co' })];
function pay(id, billId, amount, day, method, extra) { return Object.assign({ id: id, bill_id: billId, amount: amount, paid_date: day, bank_transaction_id: null, method: method, voided: false, party_opening_id: null }, extra || {}); }
var pays = [
  pay('p1', 'b1', 300, '2025-03-10', 'rtm'),                              // counts: Freight
  pay('p2', 'b2', 200, '2025-04-15', 'rtm'),                              // counts: Software (a proof on a package not attached does not move it)
  pay('p3', 'b3', 100, '2025-05-20', 'rtm'),                              // counts: Inbound freight (cost of goods), no bill number
  pay('p4', 'b4', 999, '2025-05-21', 'rtm'),                              // a deleted bill: never
  pay('p5', 'b6', 50, '2025-05-22', 'rtm', { voided: true }),            // voided: never
  pay('p6', 'b1', 70, '2025-05-23', 'advance'),                          // from an advance: never (no send in these dates)
  pay('p7', 'b2', 40, '2025-05-24', 'rtm', { party_opening_id: 'ob-1' }), // from a starting balance: never
  pay('p8', 'b1', 25, '2024-12-20', 'rtm'),                              // counts on RTM's proof date (1 Feb 2025)
  pay('p10', 'b2', 60, '2025-06-05', 'historical_reconciliation', { bank_transaction_id: 'bt-1' }), // an older payment matched to an RTM transfer: counts
  pay('p11', 'b1', 400, '2026-11-06', 'rtm', { voided: true }),          // voided (as today's live ones): never
  pay('p12', 'b7', 80, '2025-05-25', 'rtm'),                             // another paid-through company: not RTM's
  pay('p13', 'b5', 500, '2025-05-26', 'rtm')];                           // not a KTC US bill: never
var proofLines = [{ id: 'w1', package_id: 'pk1', bill_id: 'b1', payment_id: 'p8', is_open: false, rtm_paid_date: '2025-02-01', rtm_file_id: 'f1', rtm_confirmed_at: '2025-02-02T00:00:00Z' },
  { id: 'w2', package_id: 'pk2', bill_id: 'b2', payment_id: 'p2', is_open: false, rtm_paid_date: '2024-01-01', rtm_file_id: 'f2', rtm_confirmed_at: '2025-02-02T00:00:00Z' }];
var packages = [{ id: 'pk1', status: 'attached' }, { id: 'pk2', status: 'draft' }];
var reconciliations = [{ party: 'RTM Capital', bank_transaction_id: 'bt-1', payment_ids: ['p10'] }];
// RTM Capital's record (provider_from is set on purpose: the Internal view never splits by it — see internalParty)
var parties = [{ name: 'RTM Capital', kind: 'service_provider', remainder_label: 'RTM service fee (payments − covered bills)', active: true, provider_from: '2025-01-01' }];
function rowOf(data, group, account) { var s = data.sections.filter(function (x) { return x.group === group; })[0]; return s ? s.rows.filter(function (r) { return r.account === account; })[0] : null; }
function costs(d) { return d.cogs_minor + d.expense_minor + d.other_expense_minor; }
function sameNet(a, b) { return a.net_minor === b.net_minor && a.income_minor === b.income_minor && a.other_income_minor === b.other_income_minor && costs(a) === costs(b); }
var REM = 'RTM — provisional Professional Fees';
var BRIDGE = 'Sent to RTM $1,900.00 − bills paid via RTM $685.00 = $1,215.00 stays Professional fees (“' + REM + '”).';
// v55.83-AHP — through the route, RTM’s own payment before 1 June 2026 counts too ($15 after the bills come off it)
var BRIDGE_AHP = 'Sent to RTM $1,900.00 − paid by RTM (bills and RTM’s own payments) $700.00 = $1,200.00 stays Professional fees (“' + REM + '”).';

// ---------- 1. which bank texts are sends to RTM ----------
console.log('1. which KTC bank texts are sends to RTM');
check('KTC’s own ••4221 is never RTM — not even when the text also names RTM CAPITAL', L.rtmMaskOf('ONLINE TRANSFER TO RTM CAPITAL xxxx4221') === null && L.rtmMaskOf('ONLINE TRANSFER TO xxxxxxxxxxxx4221') === null && L.KTC_OWN_MASKS['4221'] === 1);
check('an RTM account is found even when ••4221 is named first', L.rtmMaskOf('FROM xxxx4221 TO RTM CAPITAL ...9909') === '9909' && L.rtmMaskOf('FROM xxxx4221 TO RTM CAPITAL ...5555') === '5555');
check('a wire naming RTM CAPITAL with no account is still RTM (“wire”)', L.rtmMaskOf('WIRE TO RTM CAPITAL') === 'wire');
check('another consulting firm’s account is not RTM', L.rtmMaskOf('ONLINE TRANSFER TO CONSULTING CO ...7788') === null && L.rtmSendMask('ONLINE TRANSFER TO CONSULTING CO ...7788') === null);
check('a send must be a transfer or a wire', L.rtmSendMask('CARD PURCHASE ...9909') === null && L.rtmSendMask('ONLINE TRANSFER TO ...9909') === '9909');

// ---------- 2. what moves ----------
console.log('2. the sends KTC booked to Expenses');
var mv = L.ktcRtmFromWave(waveLineRows);
var pf = mv.accounts['Professional Fees'];
check('Wave: only the sends to RTM booked to Professional Fees move (1,500 + 500 − 100 back = 1,900.00), 3 lines', pf && pf.amount_minor === 190000 && pf.debit_minor === 200000 && pf.credit_minor === 10000 && pf.lines === 3 && Object.keys(mv.accounts).length === 1, mv);
check('Wave: the moved lines themselves are kept (what RTM’s Professional Fees line opens)', mv.lines.length === 3 && mv.lines.every(function (l) { return l.account_name === 'Professional Fees' && ['T1', 'T2', 'T6'].indexOf(l.wave_transaction_id) >= 0; }));
check('Wave: 2 sends (2,000.00) and 1 payment back (100.00) are counted', mv.sends === 2 && mv.sent_minor === 200000 && mv.backs === 1 && mv.back_minor === 10000, mv);
check('Wave: the consulting firm (600.00) and the ••4221 transfer (400.00) do not move', mv.list.every(function (x) { return x.mask === '9909' || x.mask === '0233'; }) && !mv.list.some(function (x) { return x.amount_minor === 60000 || x.amount_minor === 40000; }));
check('Wave: a send booked as a loan stays where KTC booked it (counted apart)', mv.not_expense.count === 1 && mv.not_expense.amount_minor === 30000 && !mv.accounts['Loan to RTM']);
check('Wave: a send with no Wave transaction number stays (counted apart)', mv.unpaired.count === 1 && mv.unpaired.amount_minor === 5000);
var cbPnl = { rows: [{ name: 'Sales', type: 'income', amountCents: 100000 }, { name: 'Professional Fees', type: 'expense', amountCents: 70000 }] };
var cbRows = L.pnlRowsFromClickbooks(cbPnl);
var cbGl = { rows: [
  { date: '2026-11-05', accountName: 'Professional Fees', description: 'ONLINE TRANSFER TO RTM CAPITAL ...1654', lineDescription: '', debitCents: 50000, creditCents: 0 },
  { date: '2026-11-06', accountName: 'Professional Fees', description: 'ONLINE TRANSFER TO RTM CAPITAL xxxx4221', lineDescription: '', debitCents: 20000, creditCents: 0 },
  { date: '2026-11-05', accountName: 'Test Checking', description: 'ONLINE TRANSFER TO RTM CAPITAL ...1654', lineDescription: '', debitCents: 0, creditCents: 50000 }] };
var mc = L.ktcRtmFromClickbooks(cbGl, cbRows);
check('Hub books: only the Expenses line of a send to RTM moves (500.00); ••4221 and the bank line do not; no line counts', mc.accounts['Professional Fees'] && mc.accounts['Professional Fees'].amount_minor === 50000 && mc.accounts['Professional Fees'].lines === null && Object.keys(mc.accounts).length === 1 && mc.sends === 1, mc);

// ---------- 3. the Internal view ----------
console.log('3. the Internal view: bills paid via RTM out of the sends, the rest stays Professional fees');
var Y0 = '2025-01-01', Y1 = '2025-12-31';
var billById = {}; bills.forEach(function (b) { if (b.wave_business_id === US && b.record_status !== 'deleted') { billById[b.id] = b; } });
var paysProof = pays.map(function (p) { return p.id === 'p8' ? Object.assign({}, p, { paid_date: '2025-02-01' }) : p; }); // as the server reads them (RTM's proof date)
var IN = { moved: { wave_ktc: mv }, parties: parties, pays: paysProof, billById: billById, historicalPayerByPayment: { p10: 'RTM Capital' }, cats: cats, from: Y0, to: Y1 };
var block = L.internalBlock(IN);
check('the block is Period Stats’ own (buildPaidThroughBlocks): RTM Capital, payments 1,900.00 (the sends less money back), bills 685.00, remainder 1,215.00', block && block.payer === 'RTM Capital' && block.payments_total === 1900 && block.allocations_total === 685 && block.service_fee === 1215, block);
check('which bill payments count: paid via RTM in these dates (Freight 325.00 incl. RTM’s proof date, Software 260.00 incl. an older matched one, Inbound freight 100.00) — not voided, an advance, a starting balance, another company’s, a deleted bill or another business’s', block.allocations_by_cat.map(function (c) { return c.key + ':' + c.total + ':' + c.count; }).sort().join(',') === 'freight:325:2,inbound:100:1,software:260:2', block.allocations_by_cat);
check('RTM Capital’s provider_from date is never used here (no “waiting for bills” row): the rule is sends − bills', L.internalParty(parties).provider_from === undefined && L.internalParty(parties).kind === 'service_provider' && PT.remainderRows(block).length === 1 && L.internalParty([]).name === 'RTM Capital');
var taxParts = [{ source: 'wave_ktc', rows: L.pnlRowsFromWave(waveTot) }];
var TAX = L.mergePnl(taxParts);
var ip = L.internalParts(taxParts, { wave_ktc: mv }, block);
var INT = L.mergePnl(ip.parts);
INT.remainder_accounts = ip.remainder.map(function (r) { return r.account; });
check('Tax view: Professional fees = 2,900.00 (every send to RTM in it); no “Paid via RTM” column', rowOf(TAX, 'expense', 'Professional Fees').total_minor === 290000 && TAX.sources.indexOf(L.INTERNAL_SOURCE) < 0);
check('Internal view: net profit, income and total costs are the same as the Tax view', sameNet(TAX, INT) && INT.net_minor === 685000, [TAX.net_minor, INT.net_minor, costs(TAX), costs(INT)]);
check('Internal view: Professional fees keeps only what was not sent to RTM (600.00 + 400.00 = 1,000.00)', rowOf(INT, 'expense', 'Professional Fees').total_minor === 100000, rowOf(INT, 'expense', 'Professional Fees'));
check('a bill category with a KTC account of exactly that name goes into it (Freight 50.00 + 325.00 = 375.00, in the “Paid via RTM” column)', rowOf(INT, 'expense', 'Freight').total_minor === 37500 && rowOf(INT, 'expense', 'Freight').amounts[L.INTERNAL_SOURCE] === 32500 && rowOf(INT, 'expense', 'Freight').amounts.wave_ktc === 5000);
check('a bill category with no such account gets its own line “<category> (paid via RTM)” (Software 260.00)', L.INTERNAL_VIA_SUFFIX === ' (paid via RTM)' && rowOf(INT, 'expense', 'Software (paid via RTM)').total_minor === 26000 && !rowOf(INT, 'expense', 'Software'));
check('a cost-of-goods bill category goes under Cost of goods sold (Inbound freight 100.00); net profit unchanged', rowOf(INT, 'cogs', 'Inbound freight (paid via RTM)').total_minor === 10000 && INT.cogs_minor === 10000 && TAX.cogs_minor === 0);
check('the rest stays Professional fees in Period Stats’ words: “RTM — provisional Professional Fees” = 1,215.00', rowOf(INT, 'expense', REM).total_minor === 121500 && ip.remainder.length === 1 && ip.remainder[0].account === REM);
check('remainder = payments − covered bills (1,900.00 − 685.00), and payments = what left KTC’s lines', ip.remainder_minor === ip.sent_minor - ip.covered_minor && ip.sent_minor === 190000 && ip.covered_minor === 68500 && ip.remainder_minor === 121500 && ip.bills === 5);
// the same inputs through Period Stats' own rtmAdjust (src/components/PeriodStatsTab.jsx)
var cats0 = [{ key: 'prof', label: 'Professional Fees', kind: 'expense', count: 5, total: 2900 }, { key: 'freight', label: 'Freight', kind: 'expense', count: 1, total: 50 }, { key: 'meals', label: 'Meals', kind: 'expense', count: 1, total: 200 }];
var adj = PS.rtmAdjust(cats0, block);
function adjOf(k) { return adj.filter(function (c) { return c.key === k; })[0] || {}; }
var adjRem = adj.filter(function (c) { return c.label === REM; })[0] || {};
function cents(x) { return Math.round(Number(x || 0) * 100); }
var sumAdj = adj.reduce(function (a, c) { return a + cents(c.total); }, 0); var sum0 = cats0.reduce(function (a, c) { return a + cents(c.total); }, 0);
check('Period Stats’ rtmAdjust on the same inputs: the same amounts row for row (Professional fees, Freight, Software, Inbound freight, the remainder)',
  cents(adjOf('prof').total) === rowOf(INT, 'expense', 'Professional Fees').total_minor && cents(adjOf('freight').total) === rowOf(INT, 'expense', 'Freight').total_minor &&
  cents(adjOf('software').total) === rowOf(INT, 'expense', 'Software (paid via RTM)').total_minor && cents(adjOf('inbound').total) === rowOf(INT, 'cogs', 'Inbound freight (paid via RTM)').total_minor &&
  adjOf('inbound').kind === 'cogs' && cents(adjRem.total) === rowOf(INT, 'expense', REM).total_minor, adj);
check('Period Stats’ rtmAdjust on the same inputs: the same total (nothing added, nothing lost) and the same remainder (remainderRows)', sumAdj === sum0 && costs(INT) === costs(TAX) && cents(PT.remainderRows(block)[0].total) === ip.remainder_minor && cents(adjOf('freight').via_rtm) === 32500);
var tpr = rd('src/lib/tax-pack-reports.js');
check('the math is imported from Period Stats’ lib, never copied (no remainder labels or allocation loops of its own)', /import \{ buildPaidThroughBlocks, remainderRows, partyKeyOf \} from '\.\/paid-through-blocks';/.test(tpr) && !/provisional Professional Fees|allocTotal|allocations_by_cat\)\.forEach\(function \(a\)/.test(tpr));
check('RTM’s own bank lines are gone from the Internal view (no RTM spending categories, no “not broken down yet”, no link hook)', !/rtmSpendLines|rtmSplitLinked|RTM_KTC_LINK_FIELD|INTERNAL_KEPT|INTERNAL_OVERSPENT|INTERNAL_NOT_LINKED|not broken down yet|INTERNAL_RTM_PREFIX/.test(tpr) && !/rtm_spent/.test(tpr) && L.SOURCES.via_rtm && !L.SOURCES.rtm_spent);
// Income & expenses
var ieTax = [{ source: 'wave_ktc', rows: IE.ieRowsFromWave(waveTot, 'cash') }];
var IET = IE.mergeIncomeExpenses(ieTax);
var ieIp = L.internalParts(ieTax, { wave_ktc: mv }, block);
var ieI = IE.mergeIncomeExpenses(ieIp.parts);
check('Income & expenses: net profit and total costs the same in both views', sameNet(IET, ieI), [IET.net_minor, ieI.net_minor]);
check('Income & expenses: Professional fees keeps 2 lines (1,000.00); Freight 1 line + 2 bills = 3 lines (375.00); the remainder has no line count', rowOf(ieI, 'expense', 'Professional Fees').lines === 2 && rowOf(ieI, 'expense', 'Professional Fees').amount_minor === 100000 && rowOf(ieI, 'expense', 'Freight').lines === 3 && rowOf(ieI, 'expense', 'Freight').amount_minor === 37500 && rowOf(ieI, 'expense', REM).lines_known === false);
// the plain notes
var sm = L.internalSummary({ wave_ktc: mv }, ip);
check('notes: what KTC sent and what is taken out of Professional fees', sm.notes[0] === 'KTC sent RTM $2,000.00 in 2 sends and RTM sent $100.00 back in 1 payment in these dates. $1,900.00 is taken out of Professional Fees.', sm.notes[0]);
check('notes: the bridge in one plain line (sent − bills = what stays Professional fees)', sm.notes[1] === BRIDGE && L.internalBridgeWords(sm.summary) === BRIDGE, sm.notes[1]);
check('notes: the bills, on the day RTM paid them', sm.notes.indexOf('5 payments on KTC bills marked “Paid via RTM” ($685.00) are in these dates, each counted on the day RTM paid it.') >= 0, sm.notes);
check('notes: which category went into a KTC account and which got its own line', sm.notes.indexOf('Added to the KTC account with the same name as the bill’s category: Freight.') >= 0 && sm.notes.indexOf('No KTC account has the name of these categories, so each has its own line: “Software (paid via RTM)”, “Inbound freight (paid via RTM)”.') >= 0, sm.notes);
check('notes: a cost-of-goods bill moves its amount out of Expenses; net profit stays the same', sm.notes.some(function (t) { return /cost-of-goods/.test(t) && /net profit stays the same/.test(t); }));
check('notes: the loan and the send with no transaction number are said plainly; other consulting fees stay', sm.notes.some(function (t) { return /not booked as an expense/.test(t); }) && sm.notes.some(function (t) { return /no Wave transaction number/.test(t); }) && /Other consulting fees KTC paid straight from its own bank, and KTC’s transfers to its own accounts, stay under Professional fees/.test(sm.notes[sm.notes.length - 1]));
check('no note speaks of RTM’s bank lines, double counting, or money kept / unspent', !sm.notes.some(function (t) { return /RTM bank line|shows twice|Kept at RTM|not spent|unspent|not broken down/.test(t); }), sm.notes);
// no bills in these dates → all of it stays Professional fees, said in one plain note
var noBlock = L.internalBlock({ moved: { wave_ktc: mv }, parties: parties, pays: pays.filter(function (p) { return p.voided; }), billById: billById, cats: cats, from: Y0, to: Y1 });
var ipNo = L.internalParts(taxParts, { wave_ktc: mv }, noBlock); var smNo = L.internalSummary({ wave_ktc: mv }, ipNo);
check('no bills paid via RTM: all of it stays Professional fees (one line, 1,900.00), net profit the same', ipNo.covered_minor === 0 && ipNo.remainder_minor === 190000 && rowOf(L.mergePnl(ipNo.parts), 'expense', REM).total_minor === 190000 && sameNet(TAX, L.mergePnl(ipNo.parts)));
check('no bills paid via RTM: the plain note, word for word', L.INTERNAL_NO_BILLS === 'No bills are marked “paid via RTM” in these dates, so all of it stays Professional fees. Mark a bill “Paid via RTM” in Bills to break it down.' && smNo.notes.indexOf(L.INTERNAL_NO_BILLS) >= 0 && sm.notes.indexOf(L.INTERNAL_NO_BILLS) < 0);
// bills above what was sent: one minus line in Period Stats' words, totals the same
var bigPays = paysProof.concat([pay('p20', 'b2', 2000, '2025-07-01', 'rtm')]);
var ipBig = L.internalParts(taxParts, { wave_ktc: mv }, L.internalBlock(Object.assign({}, IN, { pays: bigPays })));
check('bills above what KTC sent: “RTM — Professional Fees adjustment”, a minus line (1,900.00 − 2,685.00), totals the same', ipBig.remainder.length === 1 && ipBig.remainder[0].account === 'RTM — Professional Fees adjustment' && ipBig.remainder_minor === -78500 && sameNet(TAX, L.mergePnl(ipBig.parts)));
check('the words on screen: the Internal-only note', L.INTERNAL_NOTE === 'Internal only — not for the tax return. Money KTC sent to RTM is broken down into KTC’s bills that RTM paid (“Paid via RTM”); the rest stays Professional fees.');

// ---------- 4. who may see it ----------
console.log('4. who may see it');
var both = ['ktc', 'nextrade', 'rtm'];
check('the super admin: KTC yes, never Nextrade or RTM', L.internalViewAllowed('ktc', { superAdmin: true, companies: both }) === true && L.internalViewAllowed('nextrade', { superAdmin: true, companies: both }) === false && L.internalViewAllowed('rtm', { superAdmin: true, companies: both }) === false);
check('a person with the switch and KTC + RTM: yes; without RTM or KTC: no', L.internalViewAllowed('ktc', { internalView: true, companies: ['ktc', 'rtm'] }) === true && L.internalViewAllowed('ktc', { internalView: true, companies: ['ktc'] }) === false && L.internalViewAllowed('ktc', { internalView: true, companies: ['rtm'] }) === false);
check('an accountant: never, even with the switch', L.internalViewAllowed('ktc', { internalView: true, accountant: true, companies: ['ktc', 'rtm'] }) === false);
check('no switch: no', L.internalViewAllowed('ktc', { companies: ['ktc', 'rtm'] }) === false && L.internalViewAllowed('ktc', null) === false);
check('the switch is never given by a role (owner / admin) — super admin only', SP.SENSITIVE_PERMS ? SP.SENSITIVE_PERMS['tax_pack.internal_view'] === 1 : /SENSITIVE_PERMS\['tax_pack\.internal_view'\] = 1;/.test(rd('src/lib/server-permissions.js')));
var settings = rd('src/components/SettingsTab.jsx');
check('Settings: the “Tax pack: KTC Internal view” switch, super admin only, not in the accountant boxes', /key: 'tax_pack\.internal_view', label: 'Tax pack: KTC Internal view/.test(settings) && /SENSITIVE_PERMS_UI\['tax_pack\.internal_view'\] = true;/.test(settings) && !/TAX_PACK_ACCESS_BOXES = \[[^\]]*internal_view/.test(settings));
check('identity: an accountant never gets internalView', /internalView: !isAccountantRole\(ctx\.role\) && userHasPermission\(ctx, INTERNAL_VIEW_PERM\) === true/.test(rd('src/lib/tax-pack-identity.js')));

// ---------- 5 + 6. the route ----------
// RTM's own bank lines are in the fake database on purpose. v55.83-AHP (Max 13 Dec 2026): before 1 June 2026 RTM's own payments
// count as KTC's costs (bills win: the 5 bills, $685, come off RTM's $700 payment, so $15 of it is counted) — was: never read
var rtmBank = [{ id: 'aaaaaaaa-0000-4000-8000-000000000001', wave_business_id: 'RTM_BOOKS', account_id: 'racc1', date: '2025-03-05', posted_date: '2025-03-05', direction: 'out', amount_abs: 700, company_category: 'r_rent', name: 'LANDLORD' }];
var tables = { users: [{ id: 'p-super', role: 'owner' }], module_permissions: [], bank_transactions: rtmBank, plaid_accounts: [], company_categories: [],
  paid_through_parties: parties, vendor_bill_payments: pays, vendor_bills: bills, wire_package_lines: proofLines, wire_packages: packages, party_reconciliations: reconciliations, expense_categories: cats };
var rpcCalls = [];
function inDates(d, a) { return d >= a.p_from && d <= a.p_to; }
function rpcData(name, a) {
  if (name === 'wave_history_ledger_totals') { return { data: a.p_from <= '2025-12-31' && a.p_to >= '2025-01-01' ? waveTot : [], error: null }; }
  if (name === 'wave_history_ledger_lines') { return { data: a.p_after_month ? [] : waveLineRows.filter(function (l) { return inDates(l.posted_date, a); }), error: null }; }
  if (name === 'clickbooks_us_report_read') { return { data: a.p_report === 'general_ledger' ? { rows: cbGl.rows.filter(function (r) { return inDates(r.date, a); }) } : cbPnl, error: null }; }
  return { data: null, error: { code: 'X' } };
}
function qb(table) {
  var st = { f: [] }; var api = {};
  ['select', 'neq', 'in', 'is', 'not', 'or', 'gte', 'lte', 'order', 'limit', 'range'].forEach(function (m) { api[m] = function () { return api; }; });
  api.eq = function (c, v) { st.f.push([c, v]); return api; };
  api.maybeSingle = function () { return api.then(function (r) { return { data: (r.data || [])[0] || null, error: null }; }); };
  api.then = function (res, rej) { rpcCalls.push(['from:' + table]); var rows = (tables[table] || []).filter(function (r) { return st.f.every(function (f) { return r[f[0]] === undefined || r[f[0]] === f[1]; }); }); return Promise.resolve({ data: rows, error: null }).then(res, rej); };
  return api;
}
global.__AHC_DB = { rpc: function (name, args) { rpcCalls.push([name, args]); return Promise.resolve(rpcData(name, args)); }, from: qb };
var taxRoute = require(path.join(root, 'src/app/api/accounting/tax-pack/route.js'));
function post(body, who) { global.__AHC_WHO = who; return taxRoute.POST(new Request('https://hub.test/api/accounting/tax-pack', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer t' }, body: JSON.stringify(body) })).then(function (r) { return r.json().then(function (j) { return { status: r.status, j: j }; }); }); }
var SUPER = { isVerifiedSuperAdmin: true, profileId: 'p-super' };
function person(role, grants) { tables.users = [{ id: 'p-2', role: role }]; tables.module_permissions = grants.map(function (g) { return { user_id: 'p-2', module_name: g, has_access: true }; }); return { isVerifiedSuperAdmin: false, profileId: 'p-2' }; }
var Y = { company: 'ktc', from: Y0, to: Y1, basis: 'cash' };
function q(extra) { return Object.assign({}, Y, extra); }
function net(d) { return d.debit_minor - d.credit_minor; }
var RTM_READS = /^from:(bank_transactions|plaid_accounts|company_categories)$/;
var BILL_READS = /^from:(vendor_bill_payments|vendor_bills|paid_through_parties|expense_categories)$/;

(async function () {
  try {
    console.log('5. the Tax pack route');
    rpcCalls = [];
    var r = await post(q({ report: 'profit_loss' }), SUPER);
    check('Tax view (no switch asked): the P&L is unchanged and carries no internal rows; the switch is offered to the super admin; no bill is read', r.status === 200 && r.j.internal === undefined && r.j.internal_allowed === true && sameNet(r.j.data, TAX) && rowOf(r.j.data, 'expense', 'Professional Fees').total_minor === 290000 && !rpcCalls.some(function (c) { return BILL_READS.test(c[0]); }), r.j);
    rpcCalls = [];
    r = await post(q({ report: 'profit_loss', internal: true }), SUPER);
    var I = r.j.internal;
    check('Internal view (super admin): read, the same net profit and total costs as the Tax view of the same answer', r.status === 200 && I && I.data && sameNet(I.data, r.j.data) && I.data.net_minor === TAX.net_minor, r.j);
    check('Internal view: Professional fees 1,000.00; Freight 375.00; Software (paid via RTM) 260.00; Inbound freight (paid via RTM) 100.00; the remainder 1,215.00 − RTM’s own 15.00 (AHP) = 1,200.00', I && rowOf(I.data, 'expense', 'R rent (paid via RTM)').total_minor === 1500 && rowOf(I.data, 'expense', 'Professional Fees').total_minor === 100000 && rowOf(I.data, 'expense', 'Freight').total_minor === 37500 && rowOf(I.data, 'expense', 'Software (paid via RTM)').total_minor === 26000 && rowOf(I.data, 'cogs', 'Inbound freight (paid via RTM)').total_minor === 10000 && rowOf(I.data, 'expense', REM).total_minor === 120000, I && I.summary);
    check('Internal view: RTM’s proof-of-payment date counts (a payment recorded in Dec 2024, proved paid 1 Feb 2025, is in); a proof on a package not attached does not move one', I && I.summary.covered_minor === 70000 && I.summary.bills === 5 && I.summary.rtm_paid_minor === 1500);
    check('Internal view (AHP): RTM’s bank lines ARE read now (before 1 Jun 2026 its own payments count); KTC’s bills paid via RTM are read too', rpcCalls.some(function (c) { return c[0] === 'from:bank_transactions'; }) && rpcCalls.some(function (c) { return RTM_READS.test(c[0]); }) && rpcCalls.some(function (c) { return c[0] === 'from:vendor_bill_payments'; }) && rpcCalls.some(function (c) { return c[0] === 'from:vendor_bills'; }), rpcCalls.map(function (c) { return c[0]; }));
    check('Internal view: the Tax view data in the same answer is still the Tax view', rowOf(r.j.data, 'expense', 'Professional Fees').total_minor === 290000 && !rowOf(r.j.data, 'expense', REM));
    check('Internal view: the “Paid via RTM” column is named for the same dates; the bridge comes back; the remainder line is marked for the screens', I && I.segment.source === 'via_rtm' && I.segment.from === Y0 && I.segment.to === Y1 && /Paid via RTM/.test(I.segment.evidence) && /RTM’s own payments from its bank lines count too/.test(I.segment.evidence) && I.notes.indexOf('Sent to RTM $1,900.00 − paid by RTM (bills and RTM’s own payments) $700.00 = $1,200.00 stays Professional fees (“' + REM + '”).') >= 0 && I.data.remainder_accounts.join('|') === REM, I && I.notes);
    var INTDATA = I.data; var INTSUM = I.summary;
    r = await post(q({ report: 'ie_categories', internal: true }), SUPER);
    check('Income & expenses Internal view (super admin): the same net profit; Professional fees 2 lines; Freight 3 lines', r.status === 200 && r.j.internal && sameNet(r.j.internal.data, r.j.data) && rowOf(r.j.internal.data, 'expense', 'Professional Fees').lines === 2 && rowOf(r.j.internal.data, 'expense', 'Freight').lines === 3 && r.j.internal_allowed === true && r.j.internal.data.remainder_accounts[0] === REM, r.j);
    var IEDATA = r.j.internal.data; var IEANS = r.j;
    r = await post({ company: 'ktc', from: '2026-11-01', to: '2026-11-30', basis: 'cash', report: 'profit_loss', internal: true }, SUPER);
    var NB = r.j.internal;
    check('no bills paid via RTM in these dates (the payment of 6 Nov is voided): the Hub books’ send to RTM (500.00) stays Professional fees, the plain note says so', r.status === 200 && NB && sameNet(NB.data, r.j.data) && rowOf(NB.data, 'expense', 'Professional Fees').amounts.clickbooks === 20000 && rowOf(NB.data, 'expense', REM).total_minor === 50000 && NB.summary.bills === 0 && NB.notes.indexOf(L.INTERNAL_NO_BILLS) >= 0, NB ? NB.notes : r.j);
    var dcb = await post({ company: 'ktc', from: '2026-11-01', to: '2026-11-30', basis: 'cash', report: 'drill', account: 'Professional Fees', source: 'clickbooks', internal: true }, SUPER);
    check('the Hub books’ Professional fees open their lines less the send (1 line, 200.00)', dcb.status === 200 && dcb.j.data.count === 1 && net(dcb.j.data) === 20000, dcb.j);
    var dnb = await post({ company: 'ktc', from: '2026-11-01', to: '2026-11-30', basis: 'cash', report: 'drill', account: REM, internal: true }, SUPER);
    check('no bills: RTM’s Professional Fees line opens the Hub books’ send (500.00) and says no bills are marked', dnb.status === 200 && dnb.j.data.count === 1 && net(dnb.j.data) === 50000 && dnb.j.notes.indexOf(L.INTERNAL_NO_BILLS) >= 0, dnb.j);

    var staff = person('employee', ['tax_pack.view', 'tax_pack.company.ktc', 'tax_pack.company.rtm', 'tax_pack.internal_view']);
    r = await post(q({ report: 'profit_loss', internal: true }), staff);
    check('a person the super admin switched on (KTC + RTM): the same Internal view', r.status === 200 && r.j.internal && r.j.internal.summary.remainder_minor === 120000 && sameNet(r.j.internal.data, TAX), r.j); // AHP: − RTM’s own 15.00
    var plain = person('employee', ['tax_pack.view', 'tax_pack.company.ktc', 'tax_pack.company.rtm']);
    r = await post(q({ report: 'profit_loss' }), plain);
    check('without the switch: the Tax view only — no switch offered, no internal rows', r.status === 200 && r.j.internal_allowed === undefined && r.j.internal === undefined, r.j);
    rpcCalls = [];
    r = await post(q({ report: 'profit_loss', internal: true }), plain);
    check('without the switch: asking for the Internal view is refused (403) before any book or bill is read', r.status === 403 && r.j.error === L.INTERNAL_REFUSED && !rpcCalls.some(function (c) { return /^wave_|^clickbooks/.test(c[0]) || BILL_READS.test(c[0]); }), [r.status, rpcCalls]);
    r = await post(q({ report: 'ie_categories', internal: true }), plain);
    check('without the switch: Income & expenses Internal view refused too', r.status === 403 && r.j.error === L.INTERNAL_REFUSED);
    rpcCalls = [];
    var rd1 = await post(q({ report: 'drill', account: 'Freight', internal: true }), plain);
    var rd2 = await post(q({ report: 'ie_lines', account: 'Freight', internal: true }), plain);
    check('without the switch: the Internal view’s lines (P&L and Income & expenses) are refused, nothing read', rd1.status === 403 && rd2.status === 403 && rd1.j.error === L.INTERNAL_REFUSED && !rpcCalls.some(function (c) { return /^wave_/.test(c[0]) || BILL_READS.test(c[0]); }));
    var noRtm = person('employee', ['tax_pack.view', 'tax_pack.company.ktc', 'tax_pack.internal_view']);
    r = await post(q({ report: 'profit_loss', internal: true }), noRtm);
    var rd3 = await post(q({ report: 'drill', account: REM, internal: true }), noRtm);
    check('the switch without RTM: refused (RTM in the Tax pack is required), lines too', r.status === 403 && r.j.error === L.INTERNAL_REFUSED && rd3.status === 403);
    var owner = person('owner', ['tax_pack.view', 'tax_pack.company.ktc', 'tax_pack.company.rtm']);
    r = await post(q({ report: 'profit_loss', internal: true }), owner);
    var ownerPlain = await post(q({ report: 'profit_loss' }), owner);
    check('an owner without the switch: refused (no role gives it); the plain P&L offers no switch', r.status === 403 && r.j.error === L.INTERNAL_REFUSED && ownerPlain.status === 200 && ownerPlain.j.internal_allowed === undefined, [r.j, ownerPlain.status]);
    var acct = person('accountant', ['tax_pack.view', 'tax_pack.company.ktc', 'tax_pack.company.rtm', 'tax_pack.internal_view']);
    r = await post(q({ report: 'profit_loss' }), acct);
    check('an accountant (even with the switch): the P&L without the switch and without internal rows', r.status === 200 && r.j.internal_allowed === undefined && r.j.internal === undefined, r.j);
    rpcCalls = [];
    r = await post(q({ report: 'profit_loss', internal: true }), acct);
    var rd4 = await post(q({ report: 'drill', account: REM, internal: true }), acct);
    check('an accountant asking for the Internal view or its lines: refused (403), nothing read', r.status === 403 && r.j.error === L.INTERNAL_REFUSED && rd4.status === 403 && !rpcCalls.some(function (c) { return /^wave_/.test(c[0]) || BILL_READS.test(c[0]); }));
    r = await post(q({ report: 'ie_categories' }), acct);
    check('an accountant: Income & expenses without the switch', r.status === 200 && r.j.internal_allowed === undefined && r.j.internal === undefined);
    r = await post({ company: 'nextrade', from: Y0, to: Y1, report: 'profit_loss', internal: true }, SUPER);
    check('Nextrade (or RTM) never has an Internal view, even for the super admin', r.status === 403 && r.j.error === L.INTERNAL_REFUSED);
    r = await post(q({ report: 'balance_sheet', internal: true }), SUPER);
    check('the Internal view is on the Profit & Loss and Income & expenses only', r.status === 400);

    // ---------- 6. the lines behind every Internal view amount ----------
    console.log('6. the lines behind every Internal view amount');
    function drill(extra, who) { return post(q(Object.assign({ report: 'drill', internal: true }, extra)), who || SUPER); }
    var d = await drill({ account: 'Professional Fees', source: 'wave_ktc' });
    check('a KTC account opens its lines less the sends that moved (Professional fees: 2 lines, 1,000.00), said plainly', d.status === 200 && d.j.data.count === 2 && net(d.j.data) === 100000 && d.j.data.show_account === true && d.j.data.internal === true && d.j.notes.some(function (t) { return /^3 lines KTC booked here for money sent to RTM \(\$1,900\.00\) are not listed/.test(t); }), d.j);
    var dt = await post(q({ report: 'drill', account: 'Professional Fees', source: 'wave_ktc' }), SUPER);
    check('the Tax view’s lines are unchanged (Professional fees: 5 lines, 2,900.00)', dt.status === 200 && dt.j.data.count === 5 && net(dt.j.data) === 290000 && !dt.j.data.internal, dt.j.data);
    d = await drill({ account: 'Freight' });
    var fb = d.j.data ? d.j.data.rows.filter(function (x) { return x.source === L.INTERNAL_SOURCE; }) : [];
    check('a category with bills paid via RTM opens KTC’s line and the bills: date (RTM’s), vendor, bill number, amount (Freight: 3 lines, 375.00)', d.status === 200 && d.j.data.count === 3 && net(d.j.data) === 37500 && fb.length === 2 && fb[0].date === '2025-02-01' && fb[0].party === 'Test Freight Co' && fb[0].ref === 'Bill TF-1' && fb[0].debit_minor === 2500 && fb[1].debit_minor === 30000 && /release R-1/.test(fb[1].description) && fb.every(function (x) { return x.account === 'Freight'; }), d.j.data);
    check('the bills’ lines say what they are', d.j.notes.some(function (t) { return /KTC bills marked “Paid via RTM”, each on the day RTM paid it/.test(t); }) && d.j.segments.some(function (s) { return s.source === 'via_rtm'; }));
    d = await drill({ account: REM, source: 'via_rtm' });
    // v55.83-AHP — RTM’s own payment (15.00 left after the bills come off it) is taken off too, as its own minus line
    check('RTM’s Professional Fees line opens KTC’s sends with each bill and RTM payment taken off as a minus line: 3 sends + 5 bills + 1 RTM payment, 2,000.00 − 100.00 − 685.00 − 15.00 = 1,200.00', d.status === 200 && d.j.data.count === 9 && d.j.data.debit_minor === 200000 && d.j.data.credit_minor === 80000 && net(d.j.data) === 120000 && d.j.data.rows.every(function (x) { return x.account === REM; }) && d.j.data.rows.some(function (x) { return x.ref === 'RTM payment' && x.credit_minor === 1500 && /taken off the sends/.test(x.description); }) && d.j.notes.some(function (t) { return t.indexOf('Sent to RTM $1,900.00 − paid by RTM (bills and RTM’s own payments) $700.00 = $1,200.00') >= 0; }), d.j);
    // every row of the Internal view's Expenses and Cost of goods opens lines that add up to it
    var bad = []; var n0 = 0;
    for (var g = 0; g < INTDATA.sections.length; g++) {
      var sec = INTDATA.sections[g]; if (sec.group !== 'expense' && sec.group !== 'cogs') { continue; }
      for (var i = 0; i < sec.rows.length; i++) {
        n0++; var a = await drill({ account: sec.rows[i].account });
        if (a.status !== 200 || net(a.j.data) !== sec.rows[i].total_minor) { bad.push([sec.rows[i].account, a.status, a.j.data && net(a.j.data), sec.rows[i].total_minor]); }
      }
    }
    check('every Expenses and Cost of goods row of the Internal view opens lines that add up to it (7 rows: AHP adds RTM’s own payment line)', n0 === 7 && bad.length === 0, [n0, bad]);
    d = await drill({ group: 'expense' });
    check('the Expenses total opens lines that add up to it', d.status === 200 && net(d.j.data) === INTDATA.expense_minor, [d.j.data && net(d.j.data), INTDATA.expense_minor]);
    d = await drill({ group: 'cogs' });
    check('the Cost of goods total opens the bill in it (100.00)', d.status === 200 && net(d.j.data) === INTDATA.cogs_minor && d.j.data.count === 1 && d.j.data.rows[0].ref === 'Bill (no number)');
    d = await drill({ group: 'expense', source: 'via_rtm' });
    var viaExp = INTDATA.sections.filter(function (s) { return s.group === 'expense'; })[0].totals.via_rtm;
    check('the “Paid via RTM” column’s Expenses total opens its lines (4 bills + 3 sends − 5 bills = 1,800.00)', d.status === 200 && net(d.j.data) === viaExp && viaExp === 180000, [d.j.data && net(d.j.data), viaExp]);
    d = await drill({ account: 'Professional Fees', kind: 'balance' });
    check('the Internal view has no balances (refused plainly)', d.status === 400);
    // Income & expenses lines
    function lines(extra, who) { return post(q(Object.assign({ report: 'ie_lines', internal: true }, extra)), who || SUPER); }
    var il = await lines({ account: 'Freight' }); var IL_FREIGHT = il.j;
    var bl = il.j.data ? il.j.data.rows.filter(function (x) { return x.source === L.INTERNAL_SOURCE; }) : [];
    check('Income & expenses: a bill line carries its documents like a KTC Wave line (bill number + vendor, asked under KTC)', il.status === 200 && il.j.data.count === 3 && bl.length === 2 && bl.every(function (x) { return x.doc && x.doc.kind === 'wave' && x.doc.bill === 'TF-1' && x.doc.party === 'Test Freight Co' && !x.company; }) && IE.ieDocKey(bl[0]) === 'w:TF-1||Test Freight Co', il.j);
    check('Income & expenses: no line moves and no rule in the Internal view — said on screen and on each line', il.j.data.rows.every(function (x) { return x.move === null && x.rule === null && x.no_move === L.INTERNAL_NO_MOVES; }) && il.j.notes.indexOf(L.INTERNAL_NO_MOVES) >= 0);
    il = await lines({ account: 'Inbound freight (paid via RTM)' });
    check('Income & expenses: a bill with no number says why there is no document to look up', il.status === 200 && il.j.data.count === 1 && il.j.data.rows[0].doc === null && /no bill number/.test(il.j.data.rows[0].no_doc));
    il = await lines({ account: 'Professional Fees' });
    check('Income & expenses: a KTC category opens its lines less the sends (2 lines, 1,000.00), none movable here', il.status === 200 && il.j.data.count === 2 && il.j.data.debit_minor === 100000 && il.j.data.rows.every(function (x) { return x.move === null; }));
    il = await lines({ account: REM });
    check('Income & expenses: RTM’s Professional Fees line opens the sends less the bills and RTM’s own payment (9 lines, 1,200.00 — AHP)', il.status === 200 && il.j.data.count === 9 && net(il.j.data) === 120000);
    var bad2 = []; var n2 = 0;
    for (var g2 = 0; g2 < IEDATA.sections.length; g2++) {
      var s2 = IEDATA.sections[g2]; if (s2.group !== 'expense' && s2.group !== 'cogs') { continue; }
      for (var k = 0; k < s2.rows.length; k++) {
        n2++; var b2 = await lines({ account: s2.rows[k].account });
        if (b2.status !== 200 || net(b2.j.data) !== s2.rows[k].amount_minor || (s2.rows[k].lines_known && b2.j.data.count !== s2.rows[k].lines)) { bad2.push([s2.rows[k].account, b2.status, b2.j.data && net(b2.j.data), s2.rows[k].amount_minor]); }
      }
    }
    check('Income & expenses: every Expenses and Cost of goods category of the Internal view opens its records (lines and amounts match, 7 rows: AHP adds RTM’s own payment line)', n2 === 7 && bad2.length === 0, [n2, bad2]);
    il = await post(q({ report: 'ie_lines', account: 'Professional Fees' }), SUPER);
    check('Income & expenses Tax view: Professional fees still opens all 5 lines, movable', il.status === 200 && il.j.data.count === 5 && il.j.data.rows.some(function (x) { return x.move && x.move.book === 'wave_ktc'; }));
    var route = rd('src/app/api/accounting/tax-pack/route.js');
    var sect = route.substring(route.indexOf('async function ktcRtmMoved'), route.indexOf('function n0(v)'));
    check('the route’s Internal view reads no RTM bank lines and writes nothing', sect.length > 1000 && !/bankLines\(db, 'rtm'|bankAccounts\(db, 'rtm'|bankCategories\(db, 'rtm'|rtmHubCoverage/.test(sect) && !/\.(insert|update|upsert|delete)\(/.test(sect + rd('src/lib/tax-pack-server.js')) && /var vb = await ktcBillsViaRtm\(db, from, to\);/.test(sect));
    var srv = rd('src/lib/tax-pack-server.js'); var fn = srv.substring(srv.indexOf('async function viaRtmPays'), srv.indexOf('// Accounting portal (12 Dec 2026)'));
    check('the bill reader reads what Period Stats reads (rtm + matched older payments, proof dates, KTC US bills, categories) and nothing of RTM’s bank', /\.in\('method', \['rtm', 'historical_reconciliation'\]\)/.test(fn) && /applyVendorWirePaymentDates\(pays,/.test(fn) && /b\.wave_business_id === US_WAVE_BUSINESS_ID && b\.record_status !== 'deleted'/.test(fn) && /from\('party_reconciliations'\)/.test(fn) && !/bank_transactions|RTM_COMPANY_ID/.test(fn));

    // ---------- 7. the screens ----------
    console.log('7. the screens');
    var withL = PH.browserStubs({ '../../lib/tax-pack-reports': L });
    var R = PH.loadPortal(root, 'PortalReports.jsx', withL);
    var ctx = { ask: function () { return new Promise(function () {}); }, onExcel: function () {}, onPdf: function () {}, onOpen: function () {}, canOpen: function () { return true; } };
    var base = { ok: true, company: 'ktc', report: 'profit_loss', from: Y0, to: Y1, basis: L.TP_COMPANIES.ktc.basis, basis_key: 'cash', segments: [{ source: 'wave_ktc', from: Y0, to: Y1, label: L.SOURCES.wave_ktc }], notes: [], data: TAX };
    function html(res, more) { return RDS.renderToStaticMarkup(React.createElement(R.ReportView, Object.assign({ res: res, ctx: ctx }, more || {}))); }
    var hNo = html(base);
    check('P&L without permission: no switch', !/tp-view-switch/.test(hNo) && !/Internal view/.test(hNo));
    var hYes = html(Object.assign({}, base, { internal_allowed: true }));
    check('P&L with permission: the Tax view / Internal view switch, Tax view chosen, amounts open their lines', /tp-view-switch/.test(hYes) && />Tax view</.test(hYes) && />Internal view</.test(hYes) && /aria-pressed="true"[^>]*>Tax view</.test(hYes) && /tp-amount/.test(hYes) && !/tp-internal-summary/.test(hYes));
    check('another report never shows the switch', !/tp-view-switch/.test(html(Object.assign({}, base, { report: 'balance_sheet', data: null, internal_allowed: true }))));
    check('another company never shows the switch', !/tp-view-switch/.test(html(Object.assign({}, base, { company: 'rtm', internal_allowed: true }))));
    var full = Object.assign({}, base, { internal_allowed: true, internal: { data: INT, summary: sm.summary, notes: sm.notes, segment: L.internalSegment(Y0, Y1) } });
    var hInt = html(Object.assign({}, base, { internal_allowed: true }), { startView: 'internal', startInternal: full });
    check('Internal view: the note “Internal only — not for the tax return…” in the gold block, black on gold; no double-counting warning', hInt.indexOf(L.INTERNAL_NOTE) >= 0 && /aria-pressed="true"[^>]*>Internal view</.test(hInt) && /background:#c9a640;color:#000/.test(hInt.replace(/\s/g, '')) && !/shows twice/.test(hInt));
    check('Internal view: the tiles Sent to RTM / Bills paid via RTM / Stays Professional fees, and the bridge line', /tp-internal-summary/.test(hInt) && />Sent to RTM</.test(hInt) && />Bills paid via RTM</.test(hInt) && />Stays Professional fees</.test(hInt) && /tp-internal-bridge/.test(hInt) && hInt.indexOf(BRIDGE) >= 0 && !/not broken down|RTM spending/.test(hInt));
    check('Internal view: the bill categories and RTM’s Professional Fees line are in the table, tagged; the “Paid via RTM” column is named', /Software \(paid via RTM\)/.test(hInt) && hInt.indexOf(REM) >= 0 && />paid via RTM</.test(hInt) && />sent − bills</.test(hInt) && hInt.indexOf(L.SOURCES.via_rtm) >= 0);
    var noFull = Object.assign({}, base, { internal_allowed: true, internal: { data: L.mergePnl(ipNo.parts), summary: smNo.summary, notes: smNo.notes, segment: L.internalSegment(Y0, Y1) } });
    var hNoBills = html(Object.assign({}, base, { internal_allowed: true }), { startView: 'internal', startInternal: noFull });
    check('no bills: the plain note shows once, and the tile says none are marked', hNoBills.split(L.INTERNAL_NO_BILLS).length === 2 && /none marked in these dates/.test(hNoBills));
    var rp = rd('src/components/accounting-portal/PortalReports.jsx');
    check('Internal view: every amount opens its lines (clickable), read with internal: true; a fresh table per view', /class="tp-amount"/.test(hInt) && /var p = props\.internal === true \? Object\.assign\(\{\}, params, \{ internal: true \}\) : params;/.test(rp) && /<Pnl key=\{internalOn \? 'internal' : 'tax'\}/.test(rp));
    check('the lines panel names each line’s account in the Internal view; the column word is “Paid via RTM”', /var group = !!o\.params\.group \|\| !!\(d && d\.show_account\);/.test(rp) && /s === 'via_rtm' \? 'Paid via RTM'/.test(rp) && /' ' \+ INTERNAL_OPENS \+ ' Nothing moves in the Internal view\.'/.test(rp));
    var hNeg = RDS.renderToStaticMarkup(React.createElement(R.InternalSummary, { s: { sent_minor: 190000, covered_minor: 268500, remainder_minor: -78500, bills: 6, accounts: {}, remainder: [{ account: 'RTM — Professional Fees adjustment', amount_minor: -78500 }] } }));
    check('bills above what was sent on screen: “Professional Fees adjustment”, in red, said plainly', />Professional Fees adjustment</.test(hNeg) && /#f87171/.test(hNeg) && /more than what KTC sent/.test(hNeg));
    var EX = PH.loadPortal(root, 'portal-export.js', withL);
    var shown = R.internalShown(full);
    check('downloads of the Internal view say so in the first line and the file name; the Tax view’s do not', /INTERNAL VIEW \(not for the tax return\)/.test(EX.titleRows(shown)[0][0]) && /-INTERNAL-/.test(EX.fileName(shown, 'xlsx')) && !/INTERNAL/.test(EX.titleRows(base)[0][0] + EX.fileName(base, 'xlsx')));
    check('the shown Internal view carries the note first and the “Paid via RTM” column', shown.notes[0] === L.INTERNAL_NOTE && shown.segments.some(function (s) { return s.source === 'via_rtm'; }) && shown.data === INT);
    var ie = rd('src/components/accounting-portal/PortalIncomeExpenses.jsx');
    check('Income & expenses: the switch only when the server allows it, for KTC; read with internal: true', /var mayInternal = !!\(res && res\.ok && res\.company === company && company === 'ktc' && res\.internal_allowed === true\);/.test(ie) && /\{mayInternal && <ViewSwitch /.test(ie) && /ask\('ie_categories', \{ internal: true \}, period, true\)/.test(ie));
    check('Income & expenses: every row opens in the Internal view too, its lines read with internal: true', /var canOpen = !r\.adjustment;/.test(ie) && /openCat\(\{ account: r\.account, internal: internalOn \}\)/.test(ie) && /o\.internal \? \{ account: o\.account, internal: true \}/.test(ie));
    check('Income & expenses: “no line moves in the Internal view” on the lines panel; no move buttons there', /\{open\.internal && <div[^\n]*\{INTERNAL_NO_MOVES\}<\/div>\}/.test(ie) && /\{mayMove && !l\.move && !open\.internal && /.test(ie));
    check('Income & expenses: the Internal view’s notes right under its numbers (the no-bills note is seen), the rows tagged from the server', /data-testid="tp-internal-notes"/.test(ie) && /\(d\.remainder_accounts \|\| \[\]\)\.indexOf\(r\.account\) >= 0 \? 'sent − bills' : 'paid via RTM'/.test(ie) && /via_rtm: 'Paid via RTM'/.test(ie));
    check('Income & expenses: the bills’ documents are asked under KTC like any line (nothing asked under RTM any more)', /var qs = ieDocRefs\(shownLines\.slice\(0, limit\)\.map\(function \(x\) \{ return x\.l; \}\), docsAsked\.current\);/.test(ie) && !/company: 'rtm'|q\.company \|\| props\.company|d\.company \|\| props\.company/.test(ie));
    // the Income & expenses screen in the Internal view, painted with the route's own answers (state preset by name; no network in tests)
    var names = []; var reS = /var \[(\w+), set\w+\] = useState\(/g; var mm; while ((mm = reS.exec(ie))) { names.push(mm[1]); }
    var preset = {}; var at = 0;
    var fakeReact = Object.assign({}, React, { useState: function (init) { var nm = names[at++]; return React.useState(Object.prototype.hasOwnProperty.call(preset, nm) ? preset[nm] : init); } });
    var IEC = PH.loadPortal(root, 'PortalIncomeExpenses.jsx', PH.browserStubs({ react: fakeReact }));
    var docMap = {}; docMap['w:TF-1||Test Freight Co'] = [{ kind: 'bill', id: 'b1', which: 'main', label: 'Bill TF-1 — Test Freight Co', name: 'tf-1.pdf', date: '2025-01-15', open: true }];
    preset = { res: IEANS, view: 'internal', inner: IEANS, open: { account: 'Freight', internal: true }, lines: IL_FREIGHT, docs: docMap, docRow: 0 };
    var ieProps = { company: 'ktc', period: { from: Y0, to: Y1 }, basis: 'cash', ask: function () { return new Promise(function () {}); }, acct: { companies: { ktc: { categories_edit: true } } } };
    var hIe = RDS.renderToStaticMarkup(React.createElement(function () { at = 0; return React.createElement(IEC.default, ieProps); }));
    check('Income & expenses screen (Internal view): the notes under its numbers, the rows tagged, a bill line’s document listed, no move here', /data-testid="tp-internal-notes"/.test(hIe) && hIe.indexOf(BRIDGE_AHP) >= 0 && />paid via RTM</.test(hIe) && />sent − bills</.test(hIe) && /tf-1\.pdf/.test(hIe) && hIe.indexOf(L.INTERNAL_NO_MOVES) >= 0 && !/Fixed here/.test(hIe) && hIe.indexOf(L.INTERNAL_OPENS) >= 0, hIe.substring(0, 600));
    check('P&L: the Internal view is read from the server with internal: true (never worked out in the browser)', /ctx\.ask\('profit_loss', \{ internal: true \}, \{ from: res\.from, to: res\.to \}, true\)/.test(rp) && !/from '\.\.\/\.\.\/lib\/tax-pack-server'/.test(rp + ie));
    check('the screens no longer name RTM’s bank lines or the double-count warning', !/INTERNAL_KEPT|INTERNAL_NOT_LINKED|INTERNAL_LINKED_LABEL|RTM bank|rtm_spent/.test(rp + ie + rd('src/components/accounting-portal/portal-theme.js')));
  } catch (e) { failN++; console.log('  ✗ FAIL: threw ' + (e && e.stack)); }
  try { fs.unlinkSync(stubPath); } catch (e) { /* the stub this test wrote */ }
  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})();

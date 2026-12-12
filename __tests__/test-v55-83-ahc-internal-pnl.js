// v55.83-AHC — KTC's Internal view of the Profit & Loss and Income & expenses (Max 12 Dec 2026):
//   "there still has to be that button that we can show with the internal P&L, which shows me the breakdown. Like, so I'll see the
//    breakdown from RTM ... instead of professional fees, it'll show me as RTM, the breakdown of the actual breakdown of the expenses and
//    income. Or if for tax purposes ... it'll put everything under like professional fees"
// Checks (made-up numbers and names only — the repository is public):
//   1. which KTC bank texts are sends to RTM: KTC's own ••4221 never; another consulting firm never
//   2. the sends KTC booked to Expenses (Wave lines, Hub books ledger): only those move; a loan stays; money back counts
//   3. the Internal view: RTM's categories for the same dates + "Kept at RTM (not spent yet)" → every total and the net profit the same
//      (P&L and Income & expenses), also when RTM spent more than KTC sent
//   4. who may see it: KTC only; the super admin, or "Tax pack: Internal view" with KTC + RTM; never an accountant; never from a role
//   5. the Tax pack route: Tax view unchanged; Internal view only when asked and allowed; refused (403) before anything is read
//   6. the screens: the switch shows only when the server allows it; the Internal view says it is not for the tax return
//   node __tests__/test-v55-83-ahc-internal-pnl.js
var path = require('path'); var Module = require('module'); var fs = require('fs');
var root = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://placeholder.supabase.co'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key'; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'anon-key';
require(path.join(root, 'node_modules/sucrase/register'));
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 900))); }
function rd(rel) { return fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n'); }
console.log('KTC Internal view: RTM’s spending instead of one Professional fees line');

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
var PH = require('./helpers/accounting-portal-source');
var React = require('react'); var RDS = require('react-dom/server');

// ---------- made-up books ----------
// KTC's Wave totals for the year: Professional fees 3,000.00 paid − 100.00 back = 2,900.00
var waveTot = [
  { account_key: 'sales', account_name: 'Sales', account_group: 'Income', account_type: 'Income', debit_minor: 0, credit_minor: 1000000, lines: 10 },
  { account_key: 'prof', account_name: 'Professional Fees', account_group: 'Expense', account_type: 'Operating Expense', debit_minor: 300000, credit_minor: 10000, lines: 5 },
  { account_key: 'meals', account_name: 'Meals', account_group: 'Expense', account_type: 'Operating Expense', debit_minor: 20000, credit_minor: 0, lines: 2 },
  { account_key: 'bank', account_name: 'Test Checking', account_group: 'Asset', account_type: 'Cash and Bank', debit_minor: 1010000, credit_minor: 350000, lines: 20 },
];
var rowN = 0;
function wl(txn, day, account, group, type, debit, credit, desc) { rowN++; return { month_start: day.substring(0, 8) + '01', source_row: rowN, posted_date: day, wave_transaction_id: txn, account_name: account, account_group: group, account_type: type, debit_minor: debit, credit_minor: credit, description: desc, other_accounts: '' }; }
function send(txn, day, amt, desc, toAccount, toGroup, toType) { return [wl(txn, day, 'Test Checking', 'Asset', 'Cash and Bank', 0, amt, desc), wl(txn, day, toAccount || 'Professional Fees', toGroup || 'Expense', toType || 'Operating Expense', amt, 0, desc)]; }
var waveLineRows = [].concat(
  send('T1', '2025-03-01', 150000, 'ONLINE TRANSFER TO RTM CAPITAL REF ...9909'),                 // to RTM: moves
  send('T2', '2025-04-01', 50000, 'WIRE TRANSFER TO CHK xxxx0233'),                               // to RTM (an account the Hub has no lines for): moves
  send('T3', '2025-05-01', 60000, 'ONLINE TRANSFER TO CONSULTING CO ...7788'),                    // another consulting firm: stays
  send('T4', '2025-06-01', 40000, 'ONLINE TRANSFER TO RTM CAPITAL xxxx4221'),                     // KTC's own account: stays
  send('T5', '2025-07-01', 30000, 'ONLINE TRANSFER TO ...1654', 'Loan to RTM', 'Asset', 'Loan'),  // to RTM, booked as a loan: stays
  [wl('T6', '2025-08-01', 'Test Checking', 'Asset', 'Cash and Bank', 10000, 0, 'ONLINE TRANSFER FROM ...9909'), wl('T6', '2025-08-01', 'Professional Fees', 'Expense', 'Operating Expense', 0, 10000, 'ONLINE TRANSFER FROM ...9909')], // money back
  send('T7', '2025-09-01', 20000, 'CARD PURCHASE CAFE', 'Meals'),
  [wl('', '2025-10-01', 'Test Checking', 'Asset', 'Cash and Bank', 0, 5000, 'ONLINE TRANSFER TO ...9909')]); // no Wave transaction number
// RTM's Hub bank lines (racc2 is a private account)
var RTM = 'RTM_BOOKS';
var rtmCats = [{ company_id: RTM, key: 'fee_income', label: 'Fee income', kind: 'income' }, { company_id: RTM, key: 'r_rent', label: 'Office rent', kind: 'expense' },
  { company_id: RTM, key: 'r_soft', label: 'Software', kind: 'expense' }, { company_id: RTM, key: 'r_loan', label: 'Loan', kind: 'transfer' }];
var rtmLines = [
  { id: 'r0', wave_business_id: RTM, account_id: 'racc1', date: '2024-06-01', posted_date: '2024-06-01', direction: 'in', amount_abs: 10, company_category: 'fee_income', name: 'FIRST LINE' },
  { id: 'r1', wave_business_id: RTM, account_id: 'racc1', date: '2025-03-02', posted_date: '2025-03-02', direction: 'in', amount_abs: 1500, company_category: 'fee_income', name: 'FROM KTC' },
  { id: 'r2', wave_business_id: RTM, account_id: 'racc1', date: '2025-03-05', posted_date: '2025-03-05', direction: 'out', amount_abs: 700, company_category: 'r_rent', name: 'LANDLORD' },
  { id: 'r3', wave_business_id: RTM, account_id: 'racc1', date: '2025-04-10', posted_date: '2025-04-10', direction: 'out', amount_abs: 300, company_category: 'r_soft', name: 'SOFTWARE CO' },
  { id: 'r4', wave_business_id: RTM, account_id: 'racc1', date: '2025-05-01', posted_date: '2025-05-01', direction: 'out', amount_abs: 50, company_category: null, name: 'UNKNOWN' },
  { id: 'r5', wave_business_id: RTM, account_id: 'racc2', date: '2025-06-01', posted_date: '2025-06-01', direction: 'out', amount_abs: 100, company_category: 'r_rent', name: 'LANDLORD 2' },
  { id: 'r7', wave_business_id: RTM, account_id: 'racc1', date: '2025-07-01', posted_date: '2025-07-01', direction: 'out', amount_abs: 200, company_category: 'r_loan', name: 'LOAN' },
];
var rtmAccounts = [{ wave_business_id: RTM, plaid_account_id: 'racc1', name: 'Test RTM Checking', mask: '9909', type: 'depository', is_private: false },
  { wave_business_id: RTM, plaid_account_id: 'racc2', name: 'Test RTM Savings', mask: '3637', type: 'depository', is_private: true }];
function rowOf(data, group, account) { var s = data.sections.filter(function (x) { return x.group === group; })[0]; return s ? s.rows.filter(function (r) { return r.account === account; })[0] : null; }
var TOTALS = ['income_minor', 'cogs_minor', 'gross_profit_minor', 'expense_minor', 'other_income_minor', 'other_expense_minor', 'net_minor'];
function sameTotals(a, b) { return TOTALS.every(function (k) { return a[k] === b[k]; }); }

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
check('Wave: 2 sends (2,000.00) and 1 payment back (100.00) are counted', mv.sends === 2 && mv.sent_minor === 200000 && mv.backs === 1 && mv.back_minor === 10000, mv);
check('Wave: the consulting firm (600.00) and the ••4221 transfer (400.00) do not move', mv.list.every(function (x) { return x.mask === '9909' || x.mask === '0233'; }) && !mv.list.some(function (x) { return x.amount_minor === 60000 || x.amount_minor === 40000; }));
check('Wave: a send booked as a loan stays where KTC booked it (counted apart)', mv.not_expense.count === 1 && mv.not_expense.amount_minor === 30000 && !mv.accounts['Loan to RTM']);
check('Wave: a send with no Wave transaction number stays (counted apart)', mv.unpaired.count === 1 && mv.unpaired.amount_minor === 5000);
var cbRows = L.pnlRowsFromClickbooks({ rows: [{ name: 'Sales', type: 'income', amountCents: 100000 }, { name: 'Professional Fees', type: 'expense', amountCents: 70000 }] });
var cbGl = { rows: [
  { date: '2026-11-05', accountName: 'Professional Fees', description: 'ONLINE TRANSFER TO RTM CAPITAL ...1654', lineDescription: '', debitCents: 50000, creditCents: 0 },
  { date: '2026-11-06', accountName: 'Professional Fees', description: 'ONLINE TRANSFER TO RTM CAPITAL xxxx4221', lineDescription: '', debitCents: 20000, creditCents: 0 },
  { date: '2026-11-05', accountName: 'Test Checking', description: 'ONLINE TRANSFER TO RTM CAPITAL ...1654', lineDescription: '', debitCents: 0, creditCents: 50000 }] };
var mc = L.ktcRtmFromClickbooks(cbGl, cbRows);
check('Hub books: only the Expenses line of a send to RTM moves (500.00); ••4221 and the bank line do not; no line counts', mc.accounts['Professional Fees'] && mc.accounts['Professional Fees'].amount_minor === 50000 && mc.accounts['Professional Fees'].lines === null && Object.keys(mc.accounts).length === 1 && mc.sends === 1, mc);

// ---------- 3. the Internal view keeps every total ----------
console.log('3. the Internal view: RTM’s categories + Kept at RTM, same totals');
var taxParts = [{ source: 'wave_ktc', rows: L.pnlRowsFromWave(waveTot) }];
var TAX = L.mergePnl(taxParts);
var rtmPnl = L.pnlFromBank(rtmLines, rtmCats).rows;
var ip = L.internalParts(taxParts, { wave_ktc: mv }, rtmPnl);
var INT = L.mergePnl(ip.parts);
check('Tax view: Professional fees = 2,900.00 (every send to RTM in it)', rowOf(TAX, 'expense', 'Professional Fees').total_minor === 290000 && !TAX.sources.some(function (s) { return s === L.INTERNAL_SOURCE; }));
check('Internal view: every total and the net profit are the same as the Tax view', sameTotals(TAX, INT), [TAX.net_minor, INT.net_minor, TAX.expense_minor, INT.expense_minor]);
check('Internal view: Professional fees keeps only what was not sent to RTM (600.00 + 400.00 = 1,000.00)', rowOf(INT, 'expense', 'Professional Fees').total_minor === 100000, rowOf(INT, 'expense', 'Professional Fees'));
check('Internal view: RTM’s own categories for the same dates (Office rent 800.00, Software 300.00)', rowOf(INT, 'expense', 'RTM: Office rent').total_minor === 80000 && rowOf(INT, 'expense', 'RTM: Software').total_minor === 30000 && rowOf(INT, 'expense', 'RTM: Office rent').amounts[L.INTERNAL_SOURCE] === 80000);
check('Internal view: RTM’s income, transfers and uncategorised lines are not RTM spending', !rowOf(INT, 'expense', 'RTM: Fee income') && !rowOf(INT, 'expense', 'RTM: Loan') && !rowOf(INT, 'income', 'Fee income') && INT.income_minor === TAX.income_minor);
check('Internal view: “Kept at RTM (not spent yet)” = sent − spent = 1,900.00 − 1,100.00 = 800.00', rowOf(INT, 'expense', L.INTERNAL_KEPT).total_minor === 80000 && ip.sent_minor === 190000 && ip.spent_minor === 110000 && ip.kept_minor === 80000, ip);
var ipNeg = L.internalParts(taxParts, { wave_ktc: { accounts: { 'Professional Fees': { amount_minor: 50000, debit_minor: 50000, credit_minor: 0, lines: 1 } } } }, rtmPnl);
var NEG = L.mergePnl(ipNeg.parts);
check('RTM spent more than KTC sent (500.00 sent, 1,100.00 spent): one minus line, worded plainly, totals still the same', sameTotals(TAX, NEG) && rowOf(NEG, 'expense', L.INTERNAL_OVERSPENT).total_minor === -60000 && !rowOf(NEG, 'expense', L.INTERNAL_KEPT) && /spent more than KTC sent/.test(L.INTERNAL_OVERSPENT), ipNeg);
var negSum = L.internalSummary({ wave_ktc: { sends: 1, sent_minor: 50000, list: [{ mask: '9909', date: '2025-03-01', amount_minor: 50000 }] } }, ipNeg, { first_by_mask: { '9909': '2024-06-01' } });
check('the negative case is explained (paid from money RTM already had)', negSum.notes.some(function (t) { return /RTM spent \$600\.00 more than KTC sent/.test(t) && /already had/.test(t); }), negSum.notes);
// Income & expenses
var ieTax = [{ source: 'wave_ktc', rows: IE.ieRowsFromWave(waveTot, 'cash') }];
var IET = IE.mergeIncomeExpenses(ieTax);
var ieI = IE.mergeIncomeExpenses(L.internalParts(ieTax, { wave_ktc: mv }, IE.ieRowsFromBank(rtmLines, rtmCats).rows).parts);
var iePf = rowOf(ieI, 'expense', 'Professional Fees');
check('Income & expenses: the same totals in both views', sameTotals(IET, ieI), [IET.net_minor, ieI.net_minor]);
check('Income & expenses: Professional fees keeps 2 lines (1,000.00 debits, nothing back)', iePf && iePf.lines === 2 && iePf.debit_minor === 100000 && iePf.credit_minor === 0 && iePf.amount_minor === 100000, iePf);
check('Income & expenses: RTM’s categories carry their bank lines; the kept line has no line count', rowOf(ieI, 'expense', 'RTM: Office rent').lines === 2 && rowOf(ieI, 'expense', 'RTM: Office rent').sources.join(',') === L.INTERNAL_SOURCE && rowOf(ieI, 'expense', L.INTERNAL_KEPT).lines_known === false);
// the plain notes
var sm = L.internalSummary({ wave_ktc: mv }, ip, { review: L.rtmOutNotCategorised(rtmLines, rtmCats), private_left_out: 0, first_by_mask: { '9909': '2024-06-01' } });
check('notes: what KTC sent and what is taken out of Professional fees', sm.notes[0] === 'KTC sent RTM $2,000.00 in 2 sends and RTM sent $100.00 back in 1 payment in these dates. $1,900.00 is taken out of Professional Fees.', sm.notes[0]);
check('notes: an RTM account the Hub has no bank lines for cannot be broken down — it sits in Kept at RTM', sm.notes.some(function (t) { return /RTM ••0233 \(\$500\.00 sent\)/.test(t) && /cannot be broken down/.test(t) && t.indexOf(L.INTERNAL_KEPT) >= 0; }) && !sm.notes.some(function (t) { return /••9909 \(/.test(t); }), sm.notes);
check('notes: RTM lines not categorised yet (1, 50.00) are not RTM spending', sm.summary.review.count === 1 && sm.summary.review.amount_minor === 5000 && sm.notes.some(function (t) { return /1 RTM bank line with money out \(\$50\.00\) is not categorised yet/.test(t); }), sm.notes);
check('notes: the loan and the send with no transaction number are said plainly', sm.notes.some(function (t) { return /not booked as an expense/.test(t); }) && sm.notes.some(function (t) { return /no Wave transaction number/.test(t); }));
check('notes: other consulting fees and KTC’s own transfers stay; net profit the same', /Other consulting fees KTC paid straight from its own bank, and KTC’s transfers to its own accounts, stay under Professional fees/.test(sm.notes[sm.notes.length - 1]));
check('the words on screen: the Internal-only note', L.INTERNAL_NOTE === 'Internal only — not for the tax return. Money KTC sent to RTM is shown as what RTM spent it on.');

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

// ---------- 5. the route ----------
var tables = { users: [{ id: 'p-super', role: 'owner' }], module_permissions: [], bank_transactions: rtmLines, plaid_accounts: rtmAccounts, company_categories: rtmCats };
var rpcCalls = [];
function rpcData(name, a) {
  if (name === 'wave_history_ledger_totals') { return { data: waveTot, error: null }; }
  if (name === 'wave_history_ledger_lines') { return { data: a.p_after_month ? [] : waveLineRows, error: null }; }
  if (name === 'clickbooks_us_report_read') { return { data: a.p_report === 'general_ledger' ? cbGl : { rows: [{ name: 'Sales', type: 'income', amountCents: 100000 }, { name: 'Professional Fees', type: 'expense', amountCents: 70000 }] }, error: null }; }
  return { data: null, error: { code: 'X' } };
}
function qb(table) {
  var st = { f: [] }; var api = {};
  ['select', 'neq', 'in', 'is', 'not', 'or', 'gte', 'lte', 'order', 'limit', 'range', 'insert'].forEach(function (m) { api[m] = function () { return api; }; });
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
var Y = { company: 'ktc', from: '2025-01-01', to: '2025-12-31', basis: 'cash' };
function q(extra) { return Object.assign({}, Y, extra); }

(async function () {
  try {
    console.log('5. the Tax pack route');
    var r = await post(q({ report: 'profit_loss' }), SUPER);
    check('Tax view (no switch asked): the P&L is unchanged and carries no internal rows; the switch is offered to the super admin', r.status === 200 && r.j.internal === undefined && r.j.internal_allowed === true && sameTotals(r.j.data, TAX) && rowOf(r.j.data, 'expense', 'Professional Fees').total_minor === 290000, r.j);
    r = await post(q({ report: 'profit_loss', internal: true }), SUPER);
    var I = r.j.internal;
    check('Internal view (super admin): read, same totals as the Tax view of the same answer', r.status === 200 && I && I.data && sameTotals(I.data, r.j.data) && I.data.net_minor === TAX.net_minor, r.j);
    check('Internal view: Professional fees 1,000.00; RTM: Office rent 800.00 (private account included for the super admin); kept 800.00', I && rowOf(I.data, 'expense', 'Professional Fees').total_minor === 100000 && rowOf(I.data, 'expense', 'RTM: Office rent').total_minor === 80000 && rowOf(I.data, 'expense', L.INTERNAL_KEPT).total_minor === 80000, I && I.summary);
    check('Internal view: the Tax view data in the same answer is still the Tax view', rowOf(r.j.data, 'expense', 'Professional Fees').total_minor === 290000 && !rowOf(r.j.data, 'expense', 'RTM: Office rent'));
    check('Internal view: RTM’s column is named (same dates, not RTM’s tax year) and the plain notes come back', I && I.segment.source === 'rtm_spent' && I.segment.from === '2025-01-01' && I.segment.to === '2025-12-31' && /not RTM’s Nov–Oct tax year/.test(I.segment.evidence) && I.notes.some(function (t) { return /cannot be broken down/.test(t); }), I && I.segment);
    r = await post(q({ report: 'ie_categories', internal: true }), SUPER);
    check('Income & expenses Internal view (super admin): same totals; Professional fees 2 lines', r.status === 200 && r.j.internal && sameTotals(r.j.internal.data, r.j.data) && rowOf(r.j.internal.data, 'expense', 'Professional Fees').lines === 2 && r.j.internal_allowed === true, r.j);
    r = await post({ company: 'ktc', from: '2026-10-01', to: '2026-11-30', basis: 'cash', report: 'profit_loss', internal: true }, SUPER);
    check('across the cut-over: the Hub books’ send to RTM moves too (Hub books Professional fees 700.00 → 200.00); totals the same', r.status === 200 && r.j.internal && sameTotals(r.j.internal.data, r.j.data) && rowOf(r.j.internal.data, 'expense', 'Professional Fees').amounts.clickbooks === 20000 && r.j.internal.summary.sent_minor === 240000, r.j.internal ? r.j.internal.summary : r.j);

    var staff = person('employee', ['tax_pack.view', 'tax_pack.company.ktc', 'tax_pack.company.rtm', 'tax_pack.internal_view']);
    r = await post(q({ report: 'profit_loss', internal: true }), staff);
    check('a person the super admin switched on (KTC + RTM): the Internal view, private RTM account left out (its 100.00 sits in Kept at RTM)', r.status === 200 && r.j.internal && rowOf(r.j.internal.data, 'expense', 'RTM: Office rent').total_minor === 70000 && r.j.internal.summary.kept_minor === 90000 && r.j.internal.notes.some(function (t) { return /private bank accounts/.test(t); }) && sameTotals(r.j.internal.data, r.j.data), r.j.internal ? r.j.internal.summary : r.j);

    var plain = person('employee', ['tax_pack.view', 'tax_pack.company.ktc', 'tax_pack.company.rtm']);
    r = await post(q({ report: 'profit_loss' }), plain);
    check('without the switch: the Tax view only — no switch offered, no internal rows', r.status === 200 && r.j.internal_allowed === undefined && r.j.internal === undefined, r.j);
    rpcCalls = [];
    r = await post(q({ report: 'profit_loss', internal: true }), plain);
    check('without the switch: asking for the Internal view is refused (403) before any book is read', r.status === 403 && r.j.error === L.INTERNAL_REFUSED && !rpcCalls.some(function (c) { return /^wave_|^clickbooks|from:bank_transactions/.test(c[0]); }), [r.status, rpcCalls]);
    r = await post(q({ report: 'ie_categories', internal: true }), plain);
    check('without the switch: Income & expenses Internal view refused too', r.status === 403 && r.j.error === L.INTERNAL_REFUSED);
    var noRtm = person('employee', ['tax_pack.view', 'tax_pack.company.ktc', 'tax_pack.internal_view']);
    r = await post(q({ report: 'profit_loss', internal: true }), noRtm);
    check('the switch without RTM: refused (RTM’s lines are RTM’s books)', r.status === 403 && r.j.error === L.INTERNAL_REFUSED);
    var owner = person('owner', ['tax_pack.view', 'tax_pack.company.ktc', 'tax_pack.company.rtm']);
    r = await post(q({ report: 'profit_loss', internal: true }), owner);
    var ownerPlain = await post(q({ report: 'profit_loss' }), owner);
    check('an owner without the switch: refused (no role gives it); the plain P&L offers no switch', r.status === 403 && r.j.error === L.INTERNAL_REFUSED && ownerPlain.status === 200 && ownerPlain.j.internal_allowed === undefined, [r.j, ownerPlain.status]);
    var acct = person('accountant', ['tax_pack.view', 'tax_pack.company.ktc', 'tax_pack.company.rtm', 'tax_pack.internal_view']);
    r = await post(q({ report: 'profit_loss' }), acct);
    check('an accountant (even with the switch): the P&L without the switch and without internal rows', r.status === 200 && r.j.internal_allowed === undefined && r.j.internal === undefined, r.j);
    rpcCalls = [];
    r = await post(q({ report: 'profit_loss', internal: true }), acct);
    check('an accountant asking for the Internal view: refused (403), nothing read', r.status === 403 && r.j.error === L.INTERNAL_REFUSED && !rpcCalls.some(function (c) { return /^wave_|from:bank_transactions/.test(c[0]); }));
    r = await post(q({ report: 'ie_categories' }), acct);
    check('an accountant: Income & expenses without the switch', r.status === 200 && r.j.internal_allowed === undefined && r.j.internal === undefined);
    r = await post({ company: 'nextrade', from: '2025-01-01', to: '2025-12-31', report: 'profit_loss', internal: true }, SUPER);
    check('Nextrade (or RTM) never has an Internal view, even for the super admin', r.status === 403 && r.j.error === L.INTERNAL_REFUSED);
    r = await post(q({ report: 'balance_sheet', internal: true }), SUPER);
    check('the Internal view is on the Profit & Loss and Income & expenses only', r.status === 400);

    // ---------- 6. the screens ----------
    console.log('6. the screens');
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL) { process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost.test'; }
    var withL = PH.browserStubs({ '../../lib/tax-pack-reports': L });
    var R = PH.loadPortal(root, 'PortalReports.jsx', withL);
    var asked = [];
    var ctx = { ask: function (rep, extra) { asked.push([rep, extra]); return new Promise(function () {}); }, onExcel: function () {}, onPdf: function () {}, onOpen: function () {}, canOpen: function () { return true; } };
    var base = { ok: true, company: 'ktc', report: 'profit_loss', from: '2025-01-01', to: '2025-12-31', basis: L.TP_COMPANIES.ktc.basis, basis_key: 'cash', segments: [{ source: 'wave_ktc', from: '2025-01-01', to: '2025-12-31', label: L.SOURCES.wave_ktc }], notes: [], data: TAX };
    function html(res, more) { return RDS.renderToStaticMarkup(React.createElement(R.ReportView, Object.assign({ res: res, ctx: ctx }, more || {}))); }
    var hNo = html(base);
    check('P&L without permission: no switch', !/tp-view-switch/.test(hNo) && !/Internal view/.test(hNo));
    var hYes = html(Object.assign({}, base, { internal_allowed: true }));
    check('P&L with permission: the Tax view / Internal view switch, Tax view chosen, amounts still open their lines', /tp-view-switch/.test(hYes) && />Tax view</.test(hYes) && />Internal view</.test(hYes) && /aria-pressed="true"[^>]*>Tax view</.test(hYes) && /tp-amount/.test(hYes) && !/tp-internal-summary/.test(hYes));
    check('another report never shows the switch', !/tp-view-switch/.test(html(Object.assign({}, base, { report: 'balance_sheet', data: null, internal_allowed: true }))));
    check('another company never shows the switch', !/tp-view-switch/.test(html(Object.assign({}, base, { company: 'rtm', internal_allowed: true }))));
    var full = Object.assign({}, base, { internal_allowed: true, internal: { data: INT, summary: sm.summary, notes: sm.notes, segment: L.internalSegment('2025-01-01', '2025-12-31') } });
    var hInt = html(Object.assign({}, base, { internal_allowed: true }), { startView: 'internal', startInternal: full });
    check('Internal view: the note “Internal only — not for the tax return…”, the three numbers, RTM’s rows and the kept line', hInt.indexOf(L.INTERNAL_NOTE) >= 0 && /tp-internal-summary/.test(hInt) && /RTM: Office rent/.test(hInt) && hInt.indexOf(L.INTERNAL_KEPT) >= 0 && /Sent to RTM/.test(hInt) && /aria-pressed="true"[^>]*>Internal view</.test(hInt));
    check('Internal view: RTM’s column is named and the amounts do not open lines', /RTM’s bank lines — what RTM spent/.test(hInt) && !/class="tp-amount"/.test(hInt) && /switch to Tax view for that/.test(hInt));
    check('Internal view: the gold note is black text on gold (never light on light)', /background:#c9a640;color:#000/.test(hInt.replace(/\s/g, '')));
    var EX = PH.loadPortal(root, 'portal-export.js', withL);
    var shown = R.internalShown(full);
    check('downloads of the Internal view say so in the first line and the file name; the Tax view’s do not', /INTERNAL VIEW \(not for the tax return\)/.test(EX.titleRows(shown)[0][0]) && /-INTERNAL-/.test(EX.fileName(shown, 'xlsx')) && !/INTERNAL/.test(EX.titleRows(base)[0][0] + EX.fileName(base, 'xlsx')));
    check('the shown Internal view carries the note first and RTM’s column', shown.notes[0] === L.INTERNAL_NOTE && shown.segments.some(function (s) { return s.source === 'rtm_spent'; }) && shown.data === INT);
    var ie = rd('src/components/accounting-portal/PortalIncomeExpenses.jsx');
    check('Income & expenses: the switch only when the server allows it, for KTC; read with internal: true', /var mayInternal = !!\(res && res\.ok && res\.company === company && company === 'ktc' && res\.internal_allowed === true\);/.test(ie) && /\{mayInternal && <ViewSwitch /.test(ie) && /ask\('ie_categories', \{ internal: true \}, period, true\)/.test(ie));
    check('Income & expenses: in the Internal view the rows do not open and nothing can be moved', /var canOpen = !r\.adjustment && !internalOn;/.test(ie));
    var rp = rd('src/components/accounting-portal/PortalReports.jsx');
    check('P&L: the Internal view is read from the server with internal: true (never worked out in the browser)', /ctx\.ask\('profit_loss', \{ internal: true \}, \{ from: res\.from, to: res\.to \}, true\)/.test(rp) && !/from '\.\.\/\.\.\/lib\/tax-pack-server'/.test(rp + ie));
  } catch (e) { failN++; console.log('  ✗ FAIL: threw ' + (e && e.stack)); }
  try { fs.unlinkSync(stubPath); } catch (e) { /* the stub this test wrote */ }
  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})();

// v55.83-AKU — what RTM held for KTC on 1 June 2026 is ONE number, worked out from the bank transfers, on the Funds screen and in the
// P&L alike; RTM's bank balance of that day is no starting balance. Invented figures only.
var path = require('path'); var fs = require('fs'); var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
var FakeDb = require('./fake-supabase.js').FakeDb;
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 700))); }
var state = { perms: {}, db: null, superAdmin: false };
function stub(rel, x) { var p = require.resolve(path.join(root, rel)); require.cache[p] = { id: p, filename: p, loaded: true, exports: x }; }
stub('src/lib/verified-caller.js', { verifiedCaller: function () { return Promise.resolve({ userId: 'u1' }); } });
stub('src/lib/server-permissions.js', {
  assertPermission: function (db, uid, perm) { return Promise.resolve(state.superAdmin || state.perms[perm] ? { ok: true, ctx: { isSuperAdmin: state.superAdmin } } : { ok: false, status: 403, ctx: { isSuperAdmin: false } }); },
  loadUserPermissions: function () { return Promise.resolve({ isSuperAdmin: state.superAdmin, mp: state.perms }); },
  userHasPermission: function (ctx, perm) { return !!(ctx && ctx.mp && ctx.mp[perm]); },
});
var supa = require.resolve('@supabase/supabase-js', { paths: [root] });
require.cache[supa] = { id: supa, filename: supa, loaded: true, exports: { createClient: function () { return state.db; } } };
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test'; process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://test';
var J = require(path.join(root, 'src/lib/rtm-june-start.js')); var PF = require(path.join(root, 'src/lib/party-funds.js'));
var SRV = require(path.join(root, 'src/lib/party-funds-server.js')); var FS = require(path.join(root, 'src/lib/rtm-funding-server.js'));
var US = require(path.join(root, 'src/lib/business-of.js')).US_WAVE_BUSINESS_ID;
var RTM = 'RTM Capital', NT = 'NextTrade Industries'; var PARTIES = [{ name: NT, kind: 'affiliate' }, { name: RTM, kind: 'service_provider' }];

var ACCOUNTS = [{ plaid_account_id: 'K1', mask: '1111', wave_business_id: US, type: 'depository', is_private: false }, { plaid_account_id: 'KP', mask: '1212', wave_business_id: US, type: 'depository', is_private: true },
  { plaid_account_id: 'R1', mask: '2222', wave_business_id: 'RTM_BOOKS', type: 'depository', is_private: false }, { plaid_account_id: 'RC', mask: '3333', wave_business_id: 'RTM_BOOKS', type: 'credit', is_private: false }];
function ln(id, biz, acct, date, amt, name, x) { return Object.assign({ id: id, wave_business_id: biz, account_id: acct, direction: 'out', amount_abs: amt, amount: amt, date: date, posted_date: date, iso_currency: 'USD', name: name, merchant_name: null, pending: false, review_status: 'unreviewed', transfer_group_id: null, matched_invoice_id: null, third_party_payer: null, company_category: null }, x); }
function to(n) { return 'Online Transfer to CHK ...' + n + ' transaction#: '; }
var KTC = [
  ln('S1', US, 'K1', '2026-01-05', 50000, to(2222) + '90000001'), ln('S2', US, 'K1', '2026-05-31', 30000, 'WIRE A', { third_party_payer: RTM }),
  ln('S3', US, 'K1', '2025-12-30', 7000, to(2222) + '90000002'), ln('S4', US, 'K1', '2026-06-01', 11000, 'WIRE C', { third_party_payer: RTM }), ln('S5', US, 'K1', '2026-07-10', 9000, 'WIRE B', { third_party_payer: RTM }),
  ln('S1b', US, 'K1', '2026-01-05', 50000, to(2222) + '90000001'),                                  // the same transfer on a second line
  ln('X1', US, 'K1', '2026-02-01', 100, to(4444) + '90000004'), ln('X2', US, 'K1', '2026-02-01', 100, to(3333) + '90000005'), // another account; RTM's card
  ln('X3', US, 'KP', '2026-02-01', 100, to(2222) + '90000006'), ln('X4', US, 'K1', '2026-02-01', 100, to(2222) + '90000007', { pending: true }),
  ln('X5', US, 'K1', '2026-02-01', 100, to(2222) + '90000008', { review_status: 'duplicate' }), ln('X6', US, 'K1', '2026-02-01', 100, to(2222) + '90000009', { transfer_group_id: 'g' }),
  ln('X7', US, 'K1', '2026-02-01', 100, to(2222) + '90000010', { iso_currency: 'CAD' }), ln('X8', US, 'K1', '2026-02-01', 100, to(2222) + '90000011', { third_party_payer: NT }), ln('X9', US, 'K1', '2026-02-01', 100, 'ACH RENT')];
var SPENT = [
  ln('P1', 'RTM_BOOKS', 'R1', '2026-01-20', 21000, 'EXAMPLE HAULERS', { company_category: 'freight' }), ln('P2', 'RTM_BOOKS', 'R1', '2026-05-30', 14000, 'SAMPLE SUPPLIES', { company_category: 'vendor_payment' }),
  ln('P3', 'RTM_BOOKS', 'R1', '2026-03-03', 600, 'UNKNOWN', {}), ln('P4', 'RTM_BOOKS', 'R1', '2026-03-04', 800, 'OWN MOVE', { company_category: 'own_transfer' }),
  ln('P5', 'RTM_BOOKS', 'R1', '2025-11-01', 5000, 'LAST YEAR', { company_category: 'freight' }), ln('P6', 'RTM_BOOKS', 'R1', '2026-06-04', 2500, 'AFTER', { company_category: 'freight' }), ln('P7', 'RTM_BOOKS', 'RC', '2026-03-05', 333, 'CARD', { company_category: 'freight' })];
var NOTE = { id: 'N1', party: RTM, amount: 77.7, as_of: '2026-06-01', reason: 'bank balance of the day', visible_to_staff: true, corrects_id: null, request_id: 'rtm-2222-opening-20260601', created_at: '2026-11-20T10:00:00Z' };
var NTB = { id: 'O1', party: NT, amount: 5000, as_of: '2026-05-15', reason: 'their statement', visible_to_staff: true, corrects_id: null, request_id: 'click-0001', created_at: '2026-11-20T10:00:00Z' };

console.log('AKU — RTM starts 1 June 2026 with what it held for KTC');
var s = J.rtmJuneStart({ accounts: ACCOUNTS, sent: KTC, spent: SPENT, pays: [] });
check('sent = KTC’s two transfers of January to May (80,000): not 2025, not June, not the copy, not another account, card, private, pending, duplicate, own move, other currency or other company', s.sent === 80000 && s.transfers === 2, s);
check('paid = RTM’s categorised payments of those months (35,000); carried = 45,000; the payment without a category is said, not counted', s.paid === 35000 && s.amount === 45000 && s.no_category.count === 1 && s.no_category.total === 600, s);
var s2 = J.rtmJuneStart({ accounts: ACCOUNTS, sent: KTC, spent: SPENT, pays: [{ id: 'b', bank_transaction_id: 'S1', paid_date: '2026-01-22', amount: 21000 }, { id: 'v', bank_transaction_id: 'S1', paid_date: '2026-01-22', amount: 999, voided: true }, { id: 'l', bank_transaction_id: 'S2', paid_date: '2026-06-20', amount: 4000 }] });
check('a bill payment already recorded for RTM’s own payment counts once; a voided one and one of June or later not at all', s2.paid === 35000 && s2.amount === 45000, s2);
check('never below zero, and nothing at all when RTM has no bank account in the Hub', J.rtmJuneStart({ accounts: ACCOUNTS, sent: [KTC[1]], spent: SPENT, pays: [] }).amount === 0 && J.rtmJuneStart({ accounts: ACCOUNTS.slice(0, 2), sent: KTC, spent: SPENT, pays: [] }) === null);
check('the bank balance of 1 June is recognised as a note — only RTM’s, only that one, never a correction or NextTrade’s', J.isBankBalanceNote(NOTE) && !J.isBankBalanceNote(NTB) && !J.isBankBalanceNote(Object.assign({}, NOTE, { party: NT })) && !J.isBankBalanceNote(Object.assign({}, NOTE, { corrects_id: 'z' })) && !J.isBankBalanceNote(Object.assign({}, NOTE, { request_id: 'pf-typed' })) && !J.isBankBalanceNote(null));
var fix = { id: 'C1', party: RTM, amount: -7, corrects_id: 'N1' };
check('the note and its correction leave the balances; NextTrade’s stays; a note a live payment uses is kept', J.withoutBankBalanceNotes([NOTE, fix, NTB], [{ party_opening_id: 'N1', voided: true }]).map(function (o) { return o.id; }).join() === 'O1' && J.withoutBankBalanceNotes([NOTE, fix, NTB], [{ party_opening_id: 'N1' }]).length === 3);

var BILLS = { b1: { id: 'b1', vendor_name: 'Example Haulers', bill_number: 'E-1', bill_date: '2026-06-05', category: 'freight', total_amount: 10000, paid_via: RTM } };
var PAYS = [{ id: 'p1', bill_id: 'b1', amount: 6000, paid_date: '2026-06-10', bank_transaction_id: 'S4' }, { id: 'p2', bill_id: 'b1', amount: 4000, paid_date: '2026-07-20', bank_transaction_id: 'S2' }];
var LINES = KTC.filter(function (l) { return ['S1', 'S2', 'S3', 'S4', 'S5'].indexOf(l.id) >= 0; });
function run(from, to2, starts, entries) { return PF.partyFundsBreakdown({ parties: PARTIES, bankLines: LINES, pays: PAYS, bills: BILLS, requests: [], entries: entries || [], openings: [NTB], from: from, to: to2, starts: starts })[1]; }
var ST = {}; ST[RTM] = s; var off = run('2026-06-01', '2026-06-30'); var jun = run('2026-06-01', '2026-06-30', ST); var jul = run('2026-07-01', '2026-07-31', ST); var yr = run('2026-01-01', '2026-12-31', ST); var may = run('2026-01-01', '2026-05-31', ST); var all = run(null, null, ST);
check('June opens with exactly the carried amount and ends 45,000 + 11,000 − 6,000 = 50,000', jun.period.opening_held === 45000 && jun.period.closing_held === 50000 && jun.period.start_adjustment === 0 && jun.arithmetic_ok, jun.period);
check('July opens where June ended and ends 50,000 + 9,000 − 4,000 = 55,000 (a bill of July paid from a May transfer is taken off once)', jul.period.opening_held === 50000 && jul.period.closing_held === 55000 && jul.arithmetic_ok, jul.period);
check('the whole year ends on the same 55,000: opening + sent − bills + the start adjustment', yr.period.closing_held === 55000 && yr.period.start_adjustment !== 0 && Math.abs(yr.period.opening_held + yr.period.funds_sent - yr.period.applied_to_bills + yr.period.start_adjustment - 55000) < 0.005 && yr.arithmetic_ok && all.period.closing_held === 55000, yr.period);
check('today: 55,000 unused, and since June: 20,000 sent, 10,000 to bills', all.current.unused === 55000 && all.start.since.held === 55000 && all.start.since.funds_sent === 20000 && all.start.since.applied_to_bills === 10000, all.start);
check('dates that end before June are left as they were', may.period.closing_held === run('2026-01-01', '2026-05-31').period.closing_held && may.period.start_adjustment === 0);
check('money sent, bills, fees and the tax figures do not move at all', ['funds_sent', 'applied_to_bills', 'services_rendered', 'fee_deduction', 'tax_professional_fees', 'refunds'].every(function (k) { return jun.period[k] === off.period[k]; }) && jun.current.funds_sent === off.current.funds_sent);
var nt = PF.partyFundsBreakdown({ parties: PARTIES, bankLines: LINES, pays: PAYS, bills: BILLS, openings: [NTB], from: '2026-06-01', to: '2026-06-30', starts: ST })[0];
check('NextTrade is not touched: its own starting balance, no start day', nt.start === null && nt.current.unused === 5000 && nt.starting_balances.length === 1);
var bad = {}; bad[RTM] = { as_of: '2026-06-01', failed: true }; var bj = run('2026-06-01', '2026-06-30', bad); var bm = run('2026-01-01', '2026-05-31', bad);
check('a failed read shows no held figure (never a guess); dates before June keep theirs; the words say it', bj.period.opening_held === null && bj.period.closing_held === null && bj.current.unused === null && bj.arithmetic_ok === false && /could not be read/.test(PF.currentFundsWords(bj)) && /could not be read/.test(PF.feeExplanation(bj)) && bm.period.closing_held === may.period.closing_held);

function seed() {
  var db = new FakeDb({}); db.t.paid_through_parties = PARTIES; db.t.plaid_accounts = ACCOUNTS.map(function (a) { return Object.assign({}, a); });
  db.t.bank_transactions = KTC.concat(SPENT).map(function (l) { return Object.assign({}, l); });
  db.t.vendor_bills = [Object.assign({ wave_business_id: US, record_status: 'active', release_number: null, currency: 'USD' }, BILLS.b1)];
  db.t.vendor_bill_payments = PAYS.map(function (p) { return Object.assign({ voided: false, method: 'rtm' }, p); });
  db.t.party_money_entries = []; db.t.wire_packages = []; db.t.wire_package_lines = []; db.t.nextrade_managed_sales_balances = []; db.t.party_opening_balances = [Object.assign({}, NOTE), Object.assign({}, NTB)]; db.calls = [];
  db.rpcs.hub_party_funds_installed = function () { return { data: true, error: null }; }; db.rpcs.hub_party_opening_installed = function () { return { data: true, error: null }; };
  db.rpcs.hub_party_transfer_state = function (a, dbx) { var l = dbx.t.bank_transactions.filter(function (x) { return x.id === a.p_txn; })[0]; var used = dbx.t.vendor_bill_payments.reduce(function (n, p) { return n + (p.bank_transaction_id === a.p_txn ? p.amount : 0); }, 0); var h = l.amount_abs - used; return { data: { found: true, status: 'confirmed', amount: l.amount_abs, bills: used, fees: 0, held: h, reserved: 0, available: h }, error: null }; };
  ['hub_party_opening_add', 'hub_party_opening_pay'].forEach(function (n) { db.rpcs[n] = function (a, dbx) { dbx.calls.push([n, a.p]); return { data: { ok: true, id: 'new' }, error: null }; }; });
  state.db = db; return db;
}
var R = require(path.join(root, 'src/app/api/accounting/party-funds/route.js'));
function call(b) { return R.POST(new Request('http://x/api', { method: 'POST', body: JSON.stringify(Object.assign({ user_id: 'u1' }, b)), headers: { 'content-type': 'application/json' } })).then(function (r) { return r.json().then(function (j) { j._status = r.status; return j; }); }); }
function party(j, n) { return (j.parties || []).filter(function (p) { return p.party === n; })[0] || {}; }
function fetchAll(build) { return build().then(function (r) { if (r.error) { throw new Error(r.error.message); } return r.data || []; }); }

(async function () {
  var db = seed(); state.perms = { 'accounting.view': true, 'bills.view': true, 'accounting.view_totals': true, 'advances.manage': true }; state.superAdmin = false;
  var j = await call({ action: 'funds', from: '2026-06-01', to: '2026-06-30' }); var r = party(j, RTM);
  check('screen (staff with totals): the carried amount with where it comes from, and no bank-balance row to pay from', j.ok && r.start && r.start.amount === 45000 && r.start.sent === 80000 && r.start.paid === 35000 && r.starting_balances.length === 0 && r.start_worked_out === true, r);
  check('screen: the totals run from 1 June: 45,000 + 20,000 − 10,000 = 55,000 held, and never more available than held', r.totals && r.totals.funds_sent === 20000 && r.totals.to_bills === 10000 && r.totals.held === 55000 && r.totals.available <= 55000 && r.totals.available > 0, r.totals);
  check('screen: the P&L dates say the same numbers', r.period.opening_held === 45000 && r.period.closing_held === 50000, r.period);
  check('NextTrade keeps its own starting balance and its button', party(j, NT).starting_balances.length === 1 && party(j, NT).start === undefined && party(j, NT).start_worked_out === false);
  state.perms = { 'accounting.view': true, 'bills.view': true }; var jn = await call({ action: 'funds' }); check('without the totals permission no amount is sent', party(jn, RTM).start === undefined && JSON.stringify(party(jn, RTM)).indexOf('45000') < 0 && party(jn, RTM).totals === null);
  state.superAdmin = true; db.calls = [];
  var refuse = [await call({ action: 'opening_add', party: RTM, amount: 500, as_of: '2026-06-01', reason: 'their statement of 31 May', visible_to_staff: true, request_id: 'click-0002' }),
    await call({ action: 'opening_pay', party: RTM, opening_id: 'N1', bills: [{ bill_id: 'b1', amount: 5 }], paid_date: '2026-06-20', reference: 'ref 1', reason: 'why not', request_id: 'click-0003' }), await call({ action: 'opening_pay_candidates', party: RTM, opening_id: 'N1' })];
  check('the owner cannot type a second June amount for RTM or pay bills from the note: said plainly, nothing called', refuse.every(function (x) { return x._status === 409 && /worked out from the bank transfers/.test(x.error); }) && db.calls.length === 0, refuse);
  var ok = await call({ action: 'opening_add', party: NT, amount: 500, as_of: '2026-05-15', reason: 'their statement of 15 May', visible_to_staff: true, request_id: 'click-0004' }); check('NextTrade: adding still works', ok.ok && db.calls.length === 1, ok);
  check('nothing was written to the bank, bills or balances by looking', db.t.party_opening_balances.length === 2 && db.t.vendor_bill_payments.length === 2);

  var broken = { from: function (t) { if (t === 'plaid_accounts') { throw new Error('timeout'); } return db.from(t); } };
  var lf = await SRV.loadPartyFunds(db, { fetchAll: fetchAll, businessId: US, parties: PARTIES, pays: PAYS, bills: BILLS, entries: [], from: '2026-06-01', to: '2026-06-30', startDb: broken });
  check('the bank read fails → the report still opens, the held figures say they are not known', lf.funds[1].start.failed === true && lf.funds[1].period.closing_held === null && lf.funds[1].period.funds_sent === 11000 && lf.funds[0].start === null);
  db.fail.nextrade_managed_sales_balances = null; var realFrom = db.from.bind(db); var n = 0; db.from = function (t) { if (t === 'plaid_accounts' && ++n > 1) { throw new Error('timeout'); } return realFrom(t); };
  var jf = await call({ action: 'funds' }); db.from = realFrom; check('… and the Funds screen hides the totals with the reason', jf.ok === false || (party(jf, RTM).totals === null && /could not be read/.test(party(jf, RTM).totals_hidden)), party(jf, RTM));

  // the same number as the matching of RTM wires works with (src/lib/rtm-funding-server.js → sql/rtm-pooled-funding.sql)
  var funding = KTC.filter(function (l) { return ['S1', 'S2', 'S4', 'S5'].indexOf(l.id) >= 0; });
  var sc = await FS.pooledFundingScope(db, db, { all: true, ids: {} }, '2026-07-15', funding, null);
  var prior = sc.prior_usage.filter(function (u) { return u.date < '2026-06-01'; }).reduce(function (a, u) { return a + u.amount; }, 0);
  check('the matching of RTM wires takes off exactly the same January-to-May payments', sc.funding_lookup_failed === undefined && prior === s.paid, [prior, s.paid, sc]);

  var React = require(path.join(root, 'node_modules/react')); var H = require(path.join(root, 'node_modules/react-dom/server')); var P = require(path.join(root, 'src/components/FundsHeldPanel.jsx')); var FSent = require(path.join(root, 'src/components/FundsSent.jsx')).default;
  var box = H.renderToStaticMarkup(React.createElement(P.StartBox, { start: r.start, party: RTM }));
  check('the box says the amount, both parts, that nothing has to be picked, and the payment without a category', /Carried into 1 June 2026: \$45,000\.00/.test(box) && box.indexOf('$80,000.00') > 0 && box.indexOf('$35,000.00') > 0 && /Nothing to pick/.test(box) && /1 payment of RTM Capital from those months has no category \(\$600\.00\)/.test(box), box);
  check('a transfer from before June is not shown as money beside it', P.beforeStart(r, { date: '2026-05-31' }) === 'in the 1 June amount' && P.beforeStart(r, { date: '2025-12-30' }) === 'closed year' && P.beforeStart(r, { date: '2026-06-01' }) === '' && P.beforeStart({}, { date: '2025-01-01' }) === '');
  var panel = fs.readFileSync(path.join(root, 'src/components/FundsHeldPanel.jsx'), 'utf8');
  check('the panel shows the box, and no “+ Starting balance” for RTM', panel.indexOf('{T && p.start ? <StartBox start={p.start} party={p.party} /> : null}') > 0 && panel.indexOf('{data.can_starting_balance && !p.start_worked_out && <div') > 0);
  var X = require(path.join(root, 'src/lib/pnl-expense-detail.js')); var fnName = Object.keys(X).filter(function (k) { return /detail/i.test(k); })[0];
  function pnl(f) { return X[fnName]({ party_funds: [f] }, { cats: [] }).funding[0]; }
  var h = H.renderToStaticMarkup(React.createElement(FSent, { funding: pnl(jun) })), hy = H.renderToStaticMarkup(React.createElement(FSent, { funding: pnl(yr) })), hm = H.renderToStaticMarkup(React.createElement(FSent, { funding: pnl(may) })), hf = H.renderToStaticMarkup(React.createElement(FSent, { funding: pnl(bj) }));
  check('P&L box, June: opens with 45,000, ends with 50,000, and says where the start comes from', h.indexOf('$45,000.00') > 0 && h.indexOf('$50,000.00') > 0 && /Held on 1 June 2026: \$45,000\.00/.test(h) && h.indexOf('Set to what was held') < 0, h.length);
  check('P&L box, the year: the step from the old count to the start is its own line', /Set to what was held on 1 June 2026/.test(hy) && hy.indexOf('$55,000.00') > 0);
  check('P&L box, dates before June: says the held figure is not the real one and gives it', /does not take off what RTM Capital paid by itself/.test(hm) && hm.indexOf('$45,000.00') > 0);
  check('P&L box, failed read: a dash and the reason, never $0.00 held', /could not be read just now/.test(hf) && /Held with RTM Capital at the end<\/td><td[^>]*>—/.test(hf), hf.slice(-900));
  console.log((failN ? 'FAILED' : 'OK') + ' — ' + pass + ' passed, ' + failN + ' failed'); process.exit(failN ? 1 : 0);
})().catch(function (e) { console.log('  ✗ FAIL: crashed ' + e.stack); process.exit(1); });

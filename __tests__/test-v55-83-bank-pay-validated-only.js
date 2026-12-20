// v55.83-AFX (provisional letter) — VALIDATED BILLS ONLY, FROM A BANK LINE TOO.
// Max, 10 Dec 2026, was asked "Should paying a bill straight from a bank line also need the bill validated first?" and answered
// "Yes, block it". Wires already refused unvalidated bills; this closes the bank-line paths in the bills route:
//   record_payment (All transactions bill match, the RTM / NextTrade "cover bills" panel) and pay_bills_from_bank (Bills → Pay).
// Part 1 runs the REAL helper. Part 2 runs the REAL bills route on the in-memory database (same harness as the XX / RJ tests):
//   pending / null / rejected refused in BOTH actions, a mixed batch records ZERO payments, a bill reopened after the screen loaded
//   is refused by the server, validated bills still pay with the request-id and overpay guards intact, a Nextrade bill keeps its own
//   message, the pickers still SHOW unvalidated bills (marked) and void_payment keeps its meaning.
// Part 3 are source checks of the screen wiring (they do not prove behaviour in a browser).
// Not covered (on purpose, no SQL in this build): a database-level guard. A validation reopened in the instant between the route's
// read and its insert is not stopped by a JavaScript read alone (Codex 10 Dec); that would need reviewed SQL and Max's yes.
var path = require('path'); var Module = require('module'); var fs = require('fs');
var root = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'x';
delete process.env.ANTHROPIC_API_KEY;
require(path.join(root, 'node_modules/sucrase/register'));
var MemDB = require('./helpers/memdb-wires.js');
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 700))); }
function read(p) { return fs.readFileSync(path.join(root, p), 'utf8'); }

var BP = require(path.join(root, 'src/lib/bill-payable.js'));
var WA = require(path.join(root, 'src/lib/wire-audit.js'));

console.log('AFX — validated bills only, from a bank line too');
console.log(' Part 1 — the helper');
(function () {
  var sts = ['validated', 'pending', null, undefined, 'rejected', 'in_progress', 'VALIDATED', ''];
  var same = sts.every(function (s) { var b = { validation_status: s }; return BP.bankPayReady(b) === WA.wireReady(b); });
  check('1: bankPayReady is exactly the wire rule (wireReady) for every status, so wires and bank lines cannot drift apart', same);
  check('2: only "validated" passes; a missing bill fails closed', BP.bankPayReady({ validation_status: 'validated' }) === true && BP.bankPayReady({ validation_status: 'pending' }) === false && BP.bankPayReady(null) === false);
  var m1 = BP.notValidatedMessage([{ vendor_name: 'Port Fees', bill_number: 'P-1' }], false);
  var m2 = BP.notValidatedMessage([{ vendor_name: 'A', bill_number: '1' }, { vendor_name: 'B', bill_number: null }], true);
  check('3: the refusal names the bill, says validate first and that nothing was recorded', /Port Fees bill P-1 is not validated/.test(m1) && /Validate it in/.test(m1) && /Nothing was recorded\.$/.test(m1), m1);
  check('4: a batch refusal names every bill and says untick or validate', /A bill 1, B bill \(no number\) are not validated/.test(m2) && /Untick them, or validate them/.test(m2), m2);
})();

// ── Part 2: the real bills route ──
var US = require(path.join(root, 'src/lib/business-of.js')).US_WAVE_BUSINESS_ID;
var V1 = 'd1000000-0000-4000-8000-000000000001', V2 = 'd1000000-0000-4000-8000-000000000002', V3 = 'd1000000-0000-4000-8000-000000000003';
var P1 = 'd1000000-0000-4000-8000-000000000004', N1 = 'd1000000-0000-4000-8000-000000000005', R1 = 'd1000000-0000-4000-8000-000000000006';
var NT1 = 'd1000000-0000-4000-8000-000000000007', OLD = 'd1000000-0000-4000-8000-000000000008', RTMV = 'd1000000-0000-4000-8000-000000000009', RTMP = 'd1000000-0000-4000-8000-00000000000a';
var LINE = 'e1000000-0000-4000-8000-000000000001', LINE2 = 'e1000000-0000-4000-8000-000000000002';
function vb(id, vendor, num, total, vs, extra) { return Object.assign({ id: id, wave_business_id: US, vendor_name: vendor, bill_number: num, total_amount: total, record_status: 'active', paid_via: null, validation_status: vs, bill_date: '2026-10-01', due_date: '2026-11-01', currency: 'USD', category: 'freight' }, extra || {}); }
var db = new MemDB({
  users: [{ id: 'u1', name: 'Preparer', role: 'staff', active: true }],
  module_permissions: ['accounting.clickbooks.access', 'accounting.view', 'bills.manage', 'bills.view'].map(function (k) { return { user_id: 'u1', module_name: k, has_access: true }; }),
  vendor_bills: [
    vb(V1, 'Dray Co', 'D-1', 400, 'validated'),
    vb(V2, 'Dray Co', 'D-2', 100, 'validated'),
    vb(V3, 'Dray Co', 'D-3', 50, 'validated'),
    vb(P1, 'Port Fees', 'P-1', 200, 'pending'),
    vb(N1, 'Dray Co', 'D-4', 150, null),
    vb(R1, 'Dray Co', 'D-5', 120, 'rejected'),
    vb(NT1, 'CITY WATER', 'NXT-1', 300, null, { paid_via: 'NextTrade Industries' }),
    vb(OLD, 'Old Vendor', 'O-1', 80, 'pending'),
    vb(RTMV, 'Customs Broker', 'C-1', 60, 'validated', { paid_via: 'RTM Capital' }),
    vb(RTMP, 'Customs Broker', 'C-2', 70, 'pending', { paid_via: 'RTM Capital' })],
  company_bill_links: [{ id: 'k1', company_id: 'NEXTRADE_BOOKS', bill_id: NT1, source_bank_transaction_id: 'nx1', mode: 'created', status: 'active' }],
  // a payment recorded BEFORE this rule, on a bill that is still not validated: it stays as it is and can still be undone
  vendor_bill_payments: [{ id: 'pay-old-1', bill_id: OLD, amount: 30, paid_date: '2026-10-15', bank_transaction_id: LINE2, method: 'bank', voided: false, created_by: 'u1' }],
  vendor_bill_events: [], wire_packages: [], wire_package_lines: [], wire_package_files: [], wire_package_overrides: [], hub_audit_log: [],
  paid_through_parties: [{ name: 'RTM Capital', kind: 'service_provider' }, { name: 'NextTrade Industries', kind: 'affiliate' }],
  bank_transactions: [
    { id: LINE, wave_business_id: US, account_id: 'A1', date: '2026-11-10', posted_date: '2026-11-10', amount_abs: 1000, direction: 'out', pending: false, name: 'ACH DRAY CO', merchant_name: null, third_party_payer: null, transfer_group_id: null, iso_currency_code: 'USD' },
    { id: LINE2, wave_business_id: US, account_id: 'A1', date: '2026-10-15', posted_date: '2026-10-15', amount_abs: 30, direction: 'out', pending: false, name: 'ACH OLD VENDOR', merchant_name: null, third_party_payer: null, transfer_group_id: null, iso_currency_code: 'USD' }],
  plaid_accounts: [{ plaid_account_id: 'A1', wave_business_id: US, is_private: false }],
});
db.rpcs = { hub_payment_guards_installed: function () { return true; } };
var mockPath = path.join(__dirname, 'helpers', 'mock-supabase-js.js');
fs.writeFileSync(mockPath, 'module.exports={createClient:function(){return global.__db;}};');
var origResolve = Module._resolveFilename;
Module._resolveFilename = function (req) {
  if (req === '@supabase/supabase-js') { return mockPath; }
  if (/lib[\/]verified-caller(.js)?$/.test(req)) { return path.join(__dirname, 'helpers', 'stub-verified-caller.js'); }
  return origResolve.apply(this, arguments);
};
global.__db = db;
var bills = require(path.join(root, 'src/app/api/accounting/bills/route.js'));
async function call(body) { var res = await bills.POST({ json: function () { return Promise.resolve(Object.assign({ user_id: 'u1' }, body)); }, headers: require('./helpers/test-sign-in').signedHeaders('u1') }); var j = await res.json(); j._status = res.status; return j; }
function payRows(billId) { return db.t.vendor_bill_payments.filter(function (p) { return p.bill_id === billId && p.voided !== true; }); }
function allRows() { return db.t.vendor_bill_payments.length; }
function setVs(id, vs) { db.t.vendor_bills.filter(function (b) { return b.id === id; })[0].validation_status = vs; }
function rp(billId, amount, extra) { return call(Object.assign({ action: 'record_payment', bill_id: billId, amount: amount, paid_date: '2026-11-10', bank_transaction_id: LINE, method: 'bank' }, extra || {})); }

(async function () {
  console.log(' Part 2 — the real bills route (in-memory database)');
  var before = allRows();
  var a = await rp(P1, 100); var b = await rp(N1, 100); var c = await rp(R1, 100);
  check('10: record_payment refuses a PENDING bill (409, names it, says validate first)', a._status === 409 && /Port Fees bill P-1 is not validated/.test(a.error) && /Validate it in/.test(a.error) && a.not_validated && a.not_validated[0] === P1, a);
  check('11: record_payment refuses a bill with NO validation status (null)', b._status === 409 && /D-4 is not validated/.test(b.error), b);
  check('12: record_payment refuses a REJECTED bill', c._status === 409 && /D-5 is not validated/.test(c.error), c);
  var rt = await rp(RTMP, 50, { method: 'rtm' });
  check('13: the RTM "cover bills" path (method rtm) is refused the same way', rt._status === 409 && /C-2 is not validated/.test(rt.error), rt);
  check('14: nothing at all was recorded by those four refusals', allRows() === before && payRows(P1).length === 0 && payRows(N1).length === 0 && payRows(R1).length === 0 && payRows(RTMP).length === 0);
  var nt = await rp(NT1, 100);
  check('15: a Nextrade bill still gets its own message (paid only through NextTrade), not the validation one', nt._status === 409 && /Nextrade bill/.test(nt.error) && !/not validated/.test(nt.error), nt);

  var mix = await call({ action: 'pay_bills_from_bank', bank_transaction_id: LINE, bills: [{ bill_id: V1, amount: 400 }, { bill_id: P1, amount: 200 }], request_id: 'click-afx-mix-1' });
  check('16: pay_bills_from_bank with one validated + one pending bill refuses the WHOLE batch (409, names the pending one only)', mix._status === 409 && /Port Fees bill P-1 is not validated/.test(mix.error) && !/D-1/.test(mix.error) && /Untick it, or validate it/.test(mix.error), mix);
  check('17: the mixed batch recorded ZERO payments (not even the validated bill)', payRows(V1).length === 0 && payRows(P1).length === 0 && allRows() === before);
  var bothBad = await call({ action: 'pay_bills_from_bank', bank_transaction_id: LINE, bills: [{ bill_id: N1, amount: 100 }, { bill_id: R1, amount: 100 }], request_id: 'click-afx-bad-2' });
  check('18: a batch of null + rejected bills is refused and names both', bothBad._status === 409 && /D-4/.test(bothBad.error) && /D-5/.test(bothBad.error) && allRows() === before, bothBad);

  var lst = await call({ action: 'list' });
  var rowOf = function (id) { return (lst.bills || []).filter(function (x) { return x.id === id; })[0] || {}; };
  check('19: Bills list: a validated bill can be paid from a bank line; a pending one cannot and is marked "needs validation"', rowOf(V2).bank_payment_eligible === true && rowOf(V2).bank_payment_needs_validation === false && rowOf(P1).bank_payment_eligible === false && rowOf(P1).bank_payment_needs_validation === true, [rowOf(V2), rowOf(P1)].map(function (x) { return [x.id, x.bank_payment_eligible, x.bank_payment_needs_validation]; }));
  check('20: a Nextrade bill is neither eligible nor "needs validation" (validating it would not make it bank-payable)', rowOf(NT1).bank_payment_eligible === false && rowOf(NT1).bank_payment_needs_validation === false, [rowOf(NT1).bank_payment_eligible, rowOf(NT1).bank_payment_needs_validation]);
  // the screen loaded V2 as payable; then its validation was reopened before the click
  setVs(V2, 'pending');
  var stale = await call({ action: 'pay_bills_from_bank', bank_transaction_id: LINE, bills: [{ bill_id: V2, amount: 100 }], request_id: 'click-afx-stale-3' });
  var staleR = await rp(V2, 100);
  check('21: a bill reopened AFTER the screen loaded is refused by the server in both actions (it reads the bill fresh)', stale._status === 409 && /D-2 is not validated/.test(stale.error) && staleR._status === 409 && payRows(V2).length === 0, [stale, staleR]);
  setVs(V2, 'validated');

  var ok1 = await call({ action: 'pay_bills_from_bank', bank_transaction_id: LINE, bills: [{ bill_id: V1, amount: 400 }, { bill_id: V2, amount: 100 }], request_id: 'click-afx-ok-4' });
  check('22: validated bills still pay from a bank line (two bills, one line)', ok1.ok === true && payRows(V1).length === 1 && payRows(V2).length === 1, ok1);
  var again = await call({ action: 'pay_bills_from_bank', bank_transaction_id: LINE, bills: [{ bill_id: V1, amount: 400 }, { bill_id: V2, amount: 100 }], request_id: 'click-afx-ok-4' });
  check('23: the same click sent twice records nothing new (request-id guard kept)', again.ok === true && payRows(V1).length === 1 && payRows(V2).length === 1, again);
  var over = await rp(V3, 60);
  check('24: the overpay guard still refuses a validated bill paid above its open balance', over._status === 409 && /overpays/.test(over.error) && payRows(V3).length === 0, over);
  var ok2 = await rp(V3, 50, { request_id: 'click-afx-rp-5' });
  check('25: record_payment of a validated bill still works', ok2.ok === true && payRows(V3).length === 1, ok2);
  var ok3 = await rp(RTMV, 60, { method: 'rtm', request_id: 'click-afx-rtm-6' });
  check('26: the RTM "cover bills" path still pays a VALIDATED bill', ok3.ok === true && payRows(RTMV).length === 1, ok3);

  var cand = await call({ action: 'bill_match_candidates', bank_transaction_id: LINE });
  var cOf = function (id) { return (cand.candidates || []).filter(function (x) { return x.bill_id === id; })[0]; };
  check('27: the bank-line bill match still SHOWS an unvalidated bill, marked validated:false (so you know what to validate)', cand.ok && cOf(P1) && cOf(P1).validated === false, cand.candidates && cand.candidates.map(function (x) { return [x.ref, x.validated]; }));
  var rtmList = await call({ action: 'rtm_open_bills', payer: 'RTM Capital' });
  var rOf = function (id) { return (rtmList.bills || []).filter(function (x) { return x.id === id; })[0]; };
  check('28: the RTM "cover bills" list shows the pending bill marked validated:false (screen disables it); none is validated:true unless validated', rtmList.ok && rOf(RTMP) && rOf(RTMP).validated === false, rtmList);

  var vd = await call({ action: 'void_payment', id: 'pay-old-1', reason: 'Recorded against the wrong bank line' });
  check('29: a payment recorded before this rule on a still-unvalidated bill can still be undone (void keeps its meaning)', vd.ok === true && db.t.vendor_bill_payments.filter(function (p) { return p.id === 'pay-old-1'; })[0].voided === true, vd);

  console.log(' Part 3 — the screens (source checks; not a browser test)');
  var AT = read('src/components/AllTransactionsTab.jsx'); var BT = read('src/components/BillsTab.jsx');
  var cb = AT.substring(AT.indexOf('function createBillFromTxn()'), AT.indexOf('function billsApi('));
  check('30: "Create bill from this transaction" saves the bill only: no record_payment call, and it says to validate first', cb.length > 100 && cb.indexOf("'record_payment'") < 0 && /NOT marked paid yet/.test(cb) && /save_bill/.test(cb));
  check('31: All transactions bill match: an unvalidated bill cannot be applied (button disabled, "validate first")', /var nv3 = mPanel\.kind === 'bill' && c3\.validated === false/.test(AT) && /disabled=\{busy \|\| nv3\}/.test(AT) && /nv3 \? 'validate first' : 'apply ✓'/.test(AT) && /if \(cand\.validated === false\)/.test(AT));
  check('32: RTM "cover bills" panel: unvalidated bills are disabled and refused on Save', /disabled=\{b5\.validated === false\} value=/.test(AT) && /var nvR = picks\.filter\(function \(p\) \{ return p\.bill\.validated === false; \}\)/.test(AT));
  check('33: Bills: the green Pay button needs bank_payment_eligible (server: validated only); a grey "Pay: validate first" shows otherwise', /b\.bank_payment_needs_validation && b\.record_status === 'active'/.test(BT) && />Pay: validate first</.test(BT) && /x\.bank_payment_eligible && !pickedIds\[x\.id\]/.test(BT));
  var RT = read('src/app/api/accounting/bills/route.js');
  check('34: the route imports the shared rule and reads validation_status in both payment actions', /from '\.\.\/\.\.\/\.\.\/\.\.\/lib\/bill-payable'/.test(RT) && /select\('id, record_status, total_amount, vendor_name, bill_number, validation_status'\)\.eq\('id', billId\)/.test(RT) && /select\('id, vendor_name, bill_number, total_amount, record_status, validation_status'\)\.in\('id', pIdsP\)/.test(RT));
  var WN = read('src/components/WhatsNewWidget.jsx'); var PG = read('src/app/page.jsx');
  var top = (/BUILD_HISTORY = \[\s*\{ version: '([^']+)'/.exec(WN) || [])[1];
  // AGJ push (11 Dec): a later release goes on top, so this checks the AGI entry is kept and the badge names the newest entry (AGI or later)
  check('35: What’s New keeps this entry (on top until a later release) and the badge names the newest entry', /version: 'v55\.83-AGI'/.test(WN) && !!top && /^v55\.83-[A-Z]{3}(\.[0-9]{1,3})?$/.test(top) && top.slice(0, 10) >= 'v55.83-AGI' && PG.indexOf(top) >= 0, top); // AIC.1 (20 Dec): a fix release carries a number after its letters

  console.log('\nAFX validated bills only, from a bank line too: ' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})().catch(function (e) { console.error('CRASH', e && e.stack); process.exit(1); });

// v55.83-AAI — 🧹 Wave clean-up worklists. RUNS the real /api/accounting/ktc-worklists route with the real permission resolver, verified
// sign-in, private-account filter, payroll filter, revenue rule and history window, against in-memory stand-ins (synthetic data only).
// rev2: Codex AAI-01 (partial -> complete -> reversed; same-number invoices), AAI-02 (bank / invoice dates vs the window; super-admin
// parity), Max 3 Dec guards (transfer pair, returned check, RTM / Nextrade funds, Nextrade line), already-placed deposits, paging past 1,000.
var path = require('path'); var Module = require('module');
var root = path.join(__dirname, '..');
var SUPER = '11111111-1111-4111-8111-111111111111', STAFF = '33333333-3333-4333-8333-333333333333', OFFU = '55555555-5555-4555-8555-555555555555', NOACC = '66666666-6666-4666-8666-666666666666';
var ENV = { NEXT_PUBLIC_SUPABASE_URL: 'https://placeholder.supabase.co', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key', SUPABASE_SERVICE_ROLE_KEY: 'service-key', HUB_SUPER_ADMIN_AUTH_USER_IDS: SUPER };
Object.keys(ENV).forEach(function (k) { process.env[k] = ENV[k]; });
require(path.join(root, 'node_modules/sucrase/register'));
var FakeDb = require('./fake-supabase.js').FakeDb;
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 700))); }
console.log('AAI — KTC Wave clean-up worklists');
var KTC = 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk';
var TOK = { 'tok-super': SUPER, 'tok-staff': STAFF, 'tok-off': OFFU, 'tok-noacc': NOACC };
var world = { db: null };
function g(uid, names, on) { return names.map(function (n, i) { return { id: uid + '-' + n + '-' + i, user_id: uid, module_name: n, has_access: on !== false }; }); }
function line(id, extra) { return Object.assign({ id: id, wave_business_id: KTC, date: '2026-06-02', amount: 100, amount_abs: 100, direction: 'in', name: 'DEPOSIT', merchant_name: null, account_id: 'ACC1', classification: null, category_verified: false, matched_invoice_id: null, review_status: 'unreviewed', category_status: 'local_only', pending: false }, extra || {}); }
function fresh(windowValue) {
  var db = new FakeDb({});
  db.t.users = [{ id: SUPER, role: 'super_admin', active: true }, { id: STAFF, role: 'team', active: true }, { id: OFFU, role: 'team', active: true }, { id: NOACC, role: 'team', active: true }];
  var SW = ['accounting.view', 'bank.classify', 'payments.match'];
  db.t.module_permissions = [].concat(g(STAFF, SW), g(OFFU, SW), g(OFFU, ['pnl.view_revenue'], false), g(NOACC, ['bank.classify']));
  db.t.hub_audit_log = []; db.t.financial_visibility_permissions = []; db.t.vendor_bills = []; db.t.vendor_bill_payments = []; db.t.bank_transaction_splits = []; db.t.company_categories = [];
  db.t.expense_categories = [{ key: 'customer_payment', label: 'Customer payment', kind: 'income' }, { key: 'transfer', label: 'Transfer', kind: 'transfer' }];
  db.t.plaid_accounts = [{ plaid_account_id: 'PRIV', is_private: true }, { plaid_account_id: 'ACC1', is_private: false }];
  db.t.app_settings = windowValue ? [{ key: 'accounting_visibility_window', value: windowValue }] : [];
  db.t.bank_transactions = [
    line('P1', { amount_abs: 5000 }),                                                     // unlinked payment with a Hub bank line
    line('P2', { amount_abs: 700, date: '2026-03-01' }),                                  // older than a May window
    line('PV', { amount_abs: 900, account_id: 'PRIV' }),                                  // private account
    line('D1', { direction: 'out', amount_abs: 250, classification: 'transfer' }),        // category differs, out
    line('D2', { amount_abs: 400, classification: 'customer_payment', category_verified: true }), // category differs, already confirmed
    line('U1', { amount_abs: 60 }),                                                       // money in, no category
    line('U2', { amount_abs: 61, pending: true }),                                        // pending: not yet
    line('U3', { amount_abs: 62, review_status: 'duplicate' }),                           // duplicate: left out
    line('U4', { amount_abs: 63, classification: 'customer_payment' }),                   // already categorised
    line('X1', { amount_abs: 64, wave_business_id: 'NEXTRADE_BOOKS' })                    // another company
  ];
  db.t.accounting_invoices = [{ id: 'INV1', invoice_number: 'AMERICA 1', invoice_date: '2026-05-20', total_amount: 5000, balance_due: 5000, record_status: 'active', wave_business_id: KTC }, { id: 'INV2', invoice_number: 'AMERICA 2', invoice_date: '2026-02-20', total_amount: 700, balance_due: 0, record_status: 'active', wave_business_id: KTC }];
  db.t.accounting_invoice_payments = [];
  db.t.ktc_wave_crosswalk = [
    { id: 1, list: 'unlinked_payment', bank_transaction_id: 'P1', wave_date: '2026-06-02', amount: 5000, invoice_number: 'AMERICA 1', customer: 'CUST A', wave_account: 'M&T (8311)' },
    { id: 2, list: 'unlinked_payment', bank_transaction_id: 'P2', wave_date: '2026-03-01', amount: 700, invoice_number: 'AMERICA 2', customer: 'CUST B' },
    { id: 3, list: 'unlinked_payment', bank_transaction_id: 'PV', wave_date: '2026-06-02', amount: 900, invoice_number: 'AMERICA 9', customer: 'CUST P' },
    { id: 4, list: 'unlinked_payment', bank_transaction_id: null, wave_date: '2026-06-03', amount: 33, invoice_number: 'AMERICA 7', customer: 'CUST C', note: 'no Hub bank line matched' },
    { id: 5, list: 'category_diff', bank_transaction_id: 'D1', wave_date: '2026-06-02', amount: 250, wave_account: 'COST OF GOODS SOLD', wave_category: 'vendor_payment', hub_category_at_capture: 'transfer' },
    { id: 6, list: 'category_diff', bank_transaction_id: 'D2', wave_date: '2026-06-02', amount: 400, wave_account: 'Uncategorized Income', wave_category: 'needs_clarification', hub_category_at_capture: 'customer_payment' }
  ];
  db.rpcs.bank_visibility_profile_for_identity = function (a) { return { data: [{ profile_id: a.p_auth_user_id }], error: null }; };
  db.rpcs.bank_visibility_auth_ids_for_profile = function (a) { return { data: [{ auth_user_id: a.p_profile_id }], error: null }; };
  world.db = db; return db;
}
var authClient = { auth: { getUser: function (tok) { var id = TOK[tok]; return Promise.resolve(id ? { data: { user: { id: id, email_confirmed_at: 'x' } }, error: null } : { data: { user: null }, error: { message: 'bad token' } }); } } };
function createClient(url, key) { if (key === 'anon-key') { return authClient; } return new Proxy({}, { get: function (t, k) { var d = world.db; var v = d[k]; return typeof v === 'function' ? v.bind(d) : v; } }); }
var supaPath = require.resolve('@supabase/supabase-js', { paths: [root] });
require.cache[supaPath] = { id: supaPath, filename: supaPath, loaded: true, exports: { createClient: createClient } };
var origResolve = Module._resolveFilename;
Module._resolveFilename = function (req) { if (req === '@supabase/supabase-js') { return supaPath; } if (req === 'server-only') { return path.join(__dirname, 'fake-supabase.js'); } return origResolve.apply(this, arguments); };
var R = require(path.join(root, 'src/app/api/accounting/ktc-worklists/route.js'));
function postReq(token, body) { var h = { origin: 'http://hub.test', 'content-type': 'application/json' }; if (token) { h.authorization = 'Bearer ' + token; } return new Request('http://hub.test/api/accounting/ktc-worklists', { method: 'POST', headers: h, body: JSON.stringify(body || {}) }); }
async function j(p) { var r = await p; var o = {}; try { o = await r.json(); } catch (e) { o = {}; } return { status: r.status, j: o }; }
function keys(r) { return ((r.j && r.j.items) || []).map(function (i) { return (i.bank_transaction_id || 'none') + ':' + i.status; }).sort(); }
(async function () {
  fresh();
  var a = await j(R.POST(postReq('tok-staff', { list: 'unlinked_payment' })));
  check('staff: unlinked payments = P1 (open), P2 (open), Wave-only line (open); private PV left out', a.status === 200 && JSON.stringify(keys(a)) === JSON.stringify(['P1:open', 'P2:open', 'none:open']), a);
  var p1 = ((a.j && a.j.items) || []).find(function (i) { return i.bank_transaction_id === 'P1'; });
  check('P1 carries customer, invoice number and the suggested Hub invoice', p1 && p1.customer === 'CUST A' && p1.invoice_number === 'AMERICA 1' && p1.suggested.length === 1 && p1.suggested[0].id === 'INV1', p1);
  check('counts: 3 open, 5,733.00', a.j.counts && a.j.counts.open === 3 && a.j.counts.open_amount === 5733, a.j.counts);
  world.db.t.accounting_invoice_payments.push({ bank_transaction_id: 'P1', accounting_invoice_id: 'INV1', amount: 5000, voided: false });
  var a2 = await j(R.POST(postReq('tok-staff', { list: 'unlinked_payment' })));
  check('after the payment is linked in Bank Review, P1 is done', JSON.stringify(keys(a2)) === JSON.stringify(['P1:done', 'P2:open', 'none:open']), keys(a2));
  world.db.t.accounting_invoice_payments[0].voided = true;
  var a3 = await j(R.POST(postReq('tok-staff', { list: 'unlinked_payment' })));
  check('a voided link does not count: P1 open again', keys(a3).indexOf('P1:open') >= 0, keys(a3));
  var s = await j(R.POST(postReq('tok-super', { list: 'unlinked_payment' })));
  check('super admin also sees the private-account line', keys(s).indexOf('PV:open') >= 0, keys(s));
  var off = await j(R.POST(postReq('tok-off', { list: 'unlinked_payment' })));
  check('sales/revenue switched off: customer-payment list refused (no Accounting access for a revenue-hidden person, by the existing Hub rule)', off.status === 403, off);
  var offU = await j(R.POST(postReq('tok-off', { list: 'uncategorized_in' })));
  check('sales/revenue switched off: money-in list refused', offU.status === 403, offU);
  var offD = await j(R.POST(postReq('tok-off', { list: 'category_diff' })));
  check('sales/revenue switched off: category list refused too', offD.status === 403, offD);
  var no = await j(R.POST(postReq('tok-noacc', { list: 'category_diff' })));
  check('no Accounting access: refused', no.status === 403, no);
  var anon = await j(R.POST(postReq(null, { list: 'category_diff' })));
  check('not signed in: refused', anon.status === 401 || anon.status === 403, anon);
  var spoof = await j(R.POST(postReq('tok-staff', { list: 'category_diff', user_id: SUPER })));
  check('a body user_id that is not the signed-in user is refused', spoof.status === 403, spoof);
  var d = await j(R.POST(postReq('tok-staff', { list: 'category_diff' })));
  check('category differences: D1 open (Hub transfer vs Wave COGS), D2 done (confirmed)', JSON.stringify(keys(d)) === JSON.stringify(['D1:open', 'D2:done']), keys(d));
  var d1 = d.j.items[0]; check('D1 shows Hub and Wave side', d1.hub_category === 'transfer' && d1.wave_account === 'COST OF GOODS SOLD', d1);
  check('D1 is a transfer: protected — no one-click category, Bank Review only, with the reason', d1.guarded === true && /transfer/i.test(d1.note || ''), d1);
  var d2 = d.j.items[1]; check('D2 (customer payment) is not protected', d2.guarded === false, d2);
  var u = await j(R.POST(postReq('tok-staff', { list: 'uncategorized_in' })));
  check('uncategorized money in: KTC only, not pending, not duplicate, not categorised, not private (P1, P2, U1)', JSON.stringify(keys(u)) === JSON.stringify(['P1:open', 'P2:open', 'U1:open']), keys(u));
  // ---- Codex AAI-01: partial -> complete -> reversed ----
  fresh();
  var P = world.db.t.accounting_invoice_payments;
  P.push({ bank_transaction_id: 'P1', accounting_invoice_id: 'INV1', amount: 1, voided: false, sync_status: 'synced' });
  var pa = await j(R.POST(postReq('tok-staff', { list: 'unlinked_payment' })));
  var pp = pa.j.items.find(function (i) { return i.bank_transaction_id === 'P1'; });
  check('AAI-01: Wave 5,000, Hub linked 1 -> still OPEN, partly linked, 4,999 left', pp && pp.status === 'open' && pp.state === 'partly_linked' && pp.applied === 1 && pp.remaining === 4999, pp);
  check('AAI-01: the open total counts what is left (4,999 + 700 + 33)', pa.j.counts.open_amount === 5732, pa.j.counts);
  P.push({ bank_transaction_id: 'P1', accounting_invoice_id: 'INV1', amount: 4999, voided: false, sync_status: 'synced' });
  var pc = await j(R.POST(postReq('tok-staff', { list: 'unlinked_payment' })));
  check('AAI-01: 1 + 4,999 linked -> done', keys(pc).indexOf('P1:done') >= 0, keys(pc));
  P[1].sync_status = 'reversed';
  var pr = await j(R.POST(postReq('tok-staff', { list: 'unlinked_payment' })));
  var prr = pr.j.items.find(function (i) { return i.bank_transaction_id === 'P1'; });
  check('AAI-01: a reversed payment (sync_status reversed, voided false) does not count -> open again, 4,999 left', prr && prr.status === 'open' && prr.remaining === 4999, prr);
  P[1].sync_status = 'synced'; P[1].amount = 6000;
  var po = await j(R.POST(postReq('tok-staff', { list: 'unlinked_payment' })));
  var poo = po.j.items.find(function (i) { return i.bank_transaction_id === 'P1'; });
  check('AAI-01: more linked than Wave had -> open, over linked', poo && poo.status === 'open' && poo.state === 'over_linked', poo);
  P.length = 0; P.push({ bank_transaction_id: 'P1', accounting_invoice_id: 'INV_OTHER', amount: 5000, voided: false });
  var px = await j(R.POST(postReq('tok-staff', { list: 'unlinked_payment' })));
  check('AAI-01: money from the line linked to a DIFFERENT invoice does not settle this one', px.j.items.find(function (i) { return i.bank_transaction_id === 'P1'; }).status === 'open', keys(px));
  fresh();
  world.db.t.accounting_invoices.push({ id: 'INV1B', invoice_number: 'AMERICA 1', invoice_date: '2026-05-21', total_amount: 5000, balance_due: 0, record_status: 'active', wave_business_id: KTC });
  world.db.t.accounting_invoice_payments.push({ bank_transaction_id: 'P1', accounting_invoice_id: 'INV1', amount: 5000, voided: false });
  var am = await j(R.POST(postReq('tok-staff', { list: 'unlinked_payment' })));
  var amm = am.j.items.find(function (i) { return i.bank_transaction_id === 'P1'; });
  check('AAI-01: two Hub invoices share the number -> never done by number alone (ambiguous, open)', amm && amm.status === 'open' && amm.state === 'ambiguous' && amm.suggested.length === 2, amm);
  fresh(); world.db.t.ktc_wave_crosswalk[0].amount = null;
  var na = await j(R.POST(postReq('tok-staff', { list: 'unlinked_payment' })));
  check('AAI-01: no Wave amount -> open for a person to check', na.j.items.find(function (i) { return i.bank_transaction_id === 'P1'; }).state === 'no_amount', keys(na));
  // ---- Codex AAI-02: every Hub record against the window ----
  fresh({ window: 'custom', customFrom: '2026-05-01' });
  world.db.t.bank_transactions.find(function (t) { return t.id === 'P1'; }).date = '2026-04-30';
  world.db.t.bank_transactions.find(function (t) { return t.id === 'D1'; }).date = '2026-04-30';
  var h = await j(R.POST(postReq('tok-staff', { list: 'unlinked_payment' })));
  check('AAI-02: Wave date 2 Jun but the Hub bank line is 30 Apr (window from 1 May): not shown, and not as a Wave-only line either', h.status === 200 && JSON.stringify(keys(h)) === JSON.stringify(['none:open']) && JSON.stringify(h.j).indexOf('CUST A') < 0, h.j);
  var hd = await j(R.POST(postReq('tok-staff', { list: 'category_diff' })));
  check('AAI-02: the same for the category list (D1 dated 30 Apr left out)', keys(hd).indexOf('D1:open') < 0, keys(hd));
  var hs = await j(R.POST(postReq('tok-super', { list: 'unlinked_payment' })));
  check('AAI-02: super admin still sees it (all-time parity)', keys(hs).indexOf('P1:open') >= 0, keys(hs));
  fresh({ window: 'custom', customFrom: '2026-05-01' });
  world.db.t.ktc_wave_crosswalk[1].wave_date = '2026-06-02'; world.db.t.bank_transactions.find(function (t) { return t.id === 'P2'; }).date = '2026-06-02';
  var oi = await j(R.POST(postReq('tok-staff', { list: 'unlinked_payment' })));
  var oii = oi.j.items.find(function (i) { return i.bank_transaction_id === 'P2'; });
  check('AAI-02: current receipt, invoice dated before the window -> the line shows, the old invoice (total / balance) does not', oii && oii.suggested.length === 0 && JSON.stringify(oi.j).indexOf('INV2') < 0, oii);
  var ois = await j(R.POST(postReq('tok-super', { list: 'unlinked_payment' })));
  check('AAI-02: super admin sees the older invoice suggested', ois.j.items.find(function (i) { return i.bank_transaction_id === 'P2'; }).suggested.length === 1, keys(ois));
  // ---- Max 3 Dec guards + money-in list ----
  fresh();
  var BT = world.db.t.bank_transactions;
  BT.push(line('G1', { amount_abs: 70, transfer_group_id: 'TG1' }));
  BT.push(line('G2', { amount_abs: 71, name: 'Online Transfer from CHK ...9909 transaction#: 1234567' }));
  BT.push(line('G3', { amount_abs: 72, company_category: 'nextrade_sales' }));
  BT.push(line('G4', { amount_abs: 73, matched_invoice_id: 'INV1' }));
  BT.push(line('G5', { amount_abs: 74 }));
  BT.push(line('G6', { amount_abs: 75, category_status: 'duplicate_of_other' }));
  world.db.t.accounting_invoice_payments.push({ bank_transaction_id: 'G5', accounting_invoice_id: 'INV1', amount: 74, voided: false });
  var gu = await j(R.POST(postReq('tok-staff', { list: 'uncategorized_in' })));
  var gi = function (id) { return gu.j.items.find(function (i) { return i.bank_transaction_id === id; }); };
  check('guard: transfer pair -> Bank Review only', gi('G1') && gi('G1').guarded === true && /transfer pair/i.test(gi('G1').note), gi('G1'));
  check('guard: money in from the RTM account (…9909) -> Bank Review only (funding rules)', gi('G2') && gi('G2').guarded === true && /RTM/i.test(gi('G2').note), gi('G2'));
  check('guard: a Nextrade line -> Bank Review only (1 June cut-off rules)', gi('G3') && gi('G3').guarded === true && /June/i.test(gi('G3').note), gi('G3'));
  check('a deposit matched to an invoice is not "no category"', !gi('G4'), gi('G4'));
  check('a deposit already placed on an invoice payment is not "no category"', !gi('G5'), gi('G5'));
  check('a duplicate (category_status) is never listed', !gi('G6'), gi('G6'));
  check('an ordinary deposit is not protected', gi('U1') && gi('U1').guarded === false, gi('U1'));
  world.db.t.accounting_invoice_payments[0].sync_status = 'void';
  var gv = await j(R.POST(postReq('tok-staff', { list: 'uncategorized_in' })));
  check('a void payment does not hide the deposit (G5 listed again)', keys(gv).indexOf('G5:open') >= 0, keys(gv));
  fresh();
  for (var n = 0; n < 1500; n++) { world.db.t.bank_transactions.push(line('M' + n, { amount_abs: 1, date: '2026-07-01' })); }
  var big = await j(R.POST(postReq('tok-super', { list: 'uncategorized_in' })));
  check('paging: 1,500 + the 4 base deposits (P1, P2, PV, U1) all read past the 1,000-row page (complete)', big.j.counts && big.j.counts.open === 1504 && big.j.complete === true, big.j.counts);
  var bad = await j(R.POST(postReq('tok-staff', { list: 'everything' })));
  check('unknown list refused', bad.status === 400, bad);
  fresh({ window: 'custom', customFrom: '2026-05-01' });
  var w = await j(R.POST(postReq('tok-staff', { list: 'unlinked_payment' })));
  check('history window from 1 May 2026: the March payment is not shown to staff', w.status === 200 && keys(w).indexOf('P2:open') < 0 && keys(w).indexOf('P1:open') >= 0, keys(w));
  var wu = await j(R.POST(postReq('tok-staff', { list: 'uncategorized_in' })));
  check('history window applies to the money-in list too', keys(wu).indexOf('P2:open') < 0, keys(wu));
  var ws = await j(R.POST(postReq('tok-super', { list: 'unlinked_payment' })));
  check('super admin sees all-time', keys(ws).indexOf('P2:open') >= 0, keys(ws));
  var origFrom = world.db.from.bind(world.db); world.db.from = function (t) { if (t === 'ktc_wave_crosswalk') { var res = Promise.resolve({ data: null, error: { message: 'relation "public.ktc_wave_crosswalk" does not exist' } }); var q = { select: function () { return q; }, eq: function () { return q; }, order: function () { return res; } }; return q; } return origFrom(t); };
  var miss = await j(R.POST(postReq('tok-staff', { list: 'category_diff' })));
  check('table not installed yet: a clear message, not an empty list', miss.status === 503 && /not installed/i.test(miss.j.error || ''), miss);
  console.log('\nAAI: ' + pass + ' passed, ' + failN + ' failed'); process.exit(failN ? 1 : 0);
})().catch(function (e) { console.log('CRASH', e && e.stack); process.exit(1); });

// Settled invoices (Max, 10 + 11 Dec 2026): "a settlement button ... it'll no longer show as being overdue ... I don't want to change
// any of the balance ... there has to be a place to put a message or notes"; "does not show as owed in customer statement ... a
// hidden settle fee ... paid in separate settle bucket that only super admin sees ... will remain open in the tax reports";
// "teal is fine"; "for the regular, just say the balance 0 as per settlement"; "only the admin can turn it on"; "the settled amount
// will be the amount that the person puts in there"; "it shows as the order is closed"; "the profit, it'll be as profit is being
// calculated now".
// 1. the pure rules (src/lib/invoice-settled.js)  2. the REAL /api/accounting/invoice-settle route on an in-memory database — the
// permission and history-window code and the audit writer are the real modules; only the sign-in check and the Supabase client are
// stand-ins  3. the real builders the screens use (status, late, Customer Overview, order close) on made-up invoices  4. the box in
// the invoice pop-up, rendered  5. source checks that say which screens leave a settled invoice out and which official reports
// (tax pack, period stats, profitability, Wave import) are NOT touched. All names and amounts are made up.
var path = require('path'); var fs = require('fs');
var root = path.join(__dirname, '..');
process.env.NEXT_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co'; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'placeholder';
require(path.join(root, 'node_modules/sucrase/register'));
var FakeDb = require('./fake-supabase.js').FakeDb;
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra))); }
function R(rel) { return fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n'); }
console.log('Settled invoices — rules, server route, screens');

// ── 1. the rules ──
var S = require(path.join(root, 'src/lib/invoice-settled.js'));
check('1.1 settled = settled_at is set (missing column before the SQL = not settled)', S.isInvoiceSettled({ settled_at: '2026-12-11T10:00:00Z' }) && !S.isInvoiceSettled({ settled_at: null }) && !S.isInvoiceSettled({}) && !S.isInvoiceSettled(null) && !S.isInvoiceSettled({ settled_at: ' ' }));
check('1.2 inside the Hub a settled invoice owes 0 ("balance 0 as per settlement"); others keep their balance', S.settledOpen({ settled_at: 'x' }, 1200) === 0 && S.settledOpen({}, 1200) === 1200 && S.SETTLED_BALANCE_TEXT === 'Balance 0 as per settlement');
check('1.3 who may settle: the super admin, or the "Mark invoices settled 🔒" switch ON; no role gives it; an OFF row wins',
  S.canSettleInvoices(true, {}, {}) === true && S.canSettleInvoices(false, { 'invoice.settle': true }, {}) === true && S.canSettleInvoices(false, {}, {}) === false
  && S.canSettleInvoices(false, { 'invoice.delete': true, 'invoice.view': true }, {}) === false && S.canSettleInvoices(false, { 'invoice.settle': true }, { 'invoice.settle': true }) === false
  && S.canSettleInvoices(false, { 'invoice.settle': false }, {}) === false && S.INVOICE_SETTLE_PERM === 'invoice.settle');
check('1.4 the settle amount typed: "1,250.50" / "$1250.5" / 99 read as numbers; text, blank and minus are refused',
  S.parseSettleAmount('1,250.50') === 1250.5 && S.parseSettleAmount('$1250.5') === 1250.5 && S.parseSettleAmount(99) === 99 && S.parseSettleAmount('0') === 0
  && S.parseSettleAmount('abc') === null && S.parseSettleAmount('') === null && S.parseSettleAmount('-5') === null && S.parseSettleAmount(null) === null);
var OPEN = { id: 'i', approval_status: 'approved', total_amount: 1000, record_status: 'active' };
function code(inv, bal, note, amt) { var r = S.settleRefusal(inv, bal, note, amt); return r.ok ? 'ok:' + r.amount : r.code; }
check('1.5 settle refusals: gone / void, draft (the All Invoices draft rule), already settled, nothing owed, no amount, amount above the invoice, no note',
  code(null, 1, 'n', 1) === 'not_found' && code(Object.assign({}, OPEN, { record_status: 'void' }), 1000, 'n', 1) === 'state'
  && code(Object.assign({}, OPEN, { approval_status: 'draft' }), 1000, 'n', 1) === 'draft' && code(Object.assign({}, OPEN, { wave_status: 'DRAFT', approval_status: 'approved' }), 1000, 'n', 1) === 'draft'
  && code(Object.assign({}, OPEN, { settled_at: 'x' }), 1000, 'n', 1) === 'already' && code(OPEN, 0, 'n', 1) === 'nothing_owed' && code(OPEN, -5, 'n', 1) === 'nothing_owed'
  && code(OPEN, 1000, 'n', 'x') === 'amount' && code(OPEN, 1000, 'n', 1000.01) === 'amount_high' && code(OPEN, 1000, '   ', 10) === 'note'
  && code(OPEN, 400, 'agreed', '250') === 'ok:250' && code(Object.assign({}, OPEN, { wave_status: 'SENT', approval_status: null }), 400, 'agreed', 0) === 'ok:0');
check('1.6 undo needs a settled invoice and a reason', S.undoRefusal(null, 'x').code === 'not_found' && S.undoRefusal(OPEN, 'x').code === 'not_settled' && S.undoRefusal({ settled_at: 'x' }, ' ').code === 'note' && S.undoRefusal({ settled_at: 'x' }, 'paid after all').ok === true);
check('1.7 the server writes ONE column on the invoice — never a money column, a note or an amount', JSON.stringify(S.settleFields('2026-12-11T00:00:00Z')) === '{"settled_at":"2026-12-11T00:00:00Z"}' && JSON.stringify(S.UNSETTLE_FIELDS) === '{"settled_at":null}' && JSON.stringify(S.SETTLED_COLUMNS) === '["settled_at"]');
var H = [{ invoice_id: 'a', action: 'settle', amount: 100, balance_at_time: 120, created_at: '2026-12-01' }, { invoice_id: 'a', action: 'undo', amount: 100, created_at: '2026-12-02' },
  { invoice_id: 'a', action: 'settle', amount: 90, balance_at_time: 120, created_at: '2026-12-03' }, { invoice_id: 'b', action: 'settle', amount: 50, balance_at_time: 50, created_at: '2026-12-02' },
  { invoice_id: 'c', action: 'settle', amount: 70, created_at: '2026-12-01' }, { invoice_id: 'c', action: 'undo', amount: 70, created_at: '2026-12-04' }];
var cs = S.currentSettlements(H);
check('1.8 the settlement that stands = the newest row per invoice, only when it is a settle (settle → undo → settle again counts once, the last amount)', cs.length === 2 && cs.filter(function (h) { return h.invoice_id === 'a'; })[0].amount === 90 && !cs.some(function (h) { return h.invoice_id === 'c'; }));
var bk = S.settleBucket(H, { a: { settled_at: 'x' }, b: { settled_at: null } });
check('1.9 the Settle bucket adds the settle amounts of invoices settled NOW (an invoice no longer settled on its row is left out)', bk.count === 1 && bk.total === 90 && S.settleBucket(H, { a: { settled_at: 'x' }, b: { settled_at: 'y' } }).total === 140);
check('1.10 the line a permitted person reads; a regular person gets the date only', S.settledLine({ settled_at: '2026-12-10T09:00:00Z' }, { actor_name: 'Pat', amount: 1200, note: 'agreed short pay' }) === 'Settled 2026-12-10 by Pat — $1,200.00: agreed short pay' && S.settledLine({ settled_at: '2026-12-10T09:00:00Z' }) === 'Settled 2026-12-10' && S.settledLine({}) === '');
check('1.11 a "column does not exist" error is recognised as "the SQL is not run yet" (and nothing else is)', S.isSettleSqlMissing({ message: 'column accounting_invoices.settled_at does not exist' }) && S.isSettleSqlMissing(new Error('relation "public.accounting_invoice_settlements" does not exist')) && !S.isSettleSqlMissing({ message: 'timeout' }) && !S.isSettleSqlMissing(null));

// ── 2. the real route ──
var state = { db: null, who: { userId: 'u' } };
function stub(rel, exportsObj) { var p = require.resolve(path.join(root, rel)); require.cache[p] = { id: p, filename: p, loaded: true, exports: exportsObj }; }
stub('src/lib/verified-caller.js', { verifiedCaller: function () { return Promise.resolve(state.who); } });
var supa = require.resolve('@supabase/supabase-js', { paths: [root] });
require.cache[supa] = { id: supa, filename: supa, loaded: true, exports: { createClient: function () { return state.db; } } };
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test';
var ROUTE = require(path.join(root, 'src/app/api/accounting/invoice-settle/route.js'));
var U = function (n) { return '00000000-0000-4000-8000-' + ('000000000000' + n).slice(-12); };
var SUPER = U(1), HOLDER = U(2), ADMIN = U(3), STAFF = U(4), OFFED = U(5);
var I_OPEN = U(101), I_PAID = U(102), I_DRAFT = U(103), I_OLD = U(104), I_EGP = U(105), I_VOID = U(106), I_PART = U(107);
var USW0 = require(path.join(root, 'src/lib/business-of.js')).US_WAVE_BUSINESS_ID; // every made-up invoice is in the KTC USA Wave business; the EGP one is therefore Egypt (the Hub's one rule)
function fresh() {
  var db = new FakeDb({});
  db.t.users = [{ id: SUPER, role: 'super_admin', name: 'Max Demo' }, { id: HOLDER, role: 'staff', name: 'Hana Holder' }, { id: ADMIN, role: 'admin', name: 'Adam Admin' }, { id: STAFF, role: 'staff', name: 'Sam Staff' }, { id: OFFED, role: 'admin', name: 'Olga Off' }];
  db.t.module_permissions = [{ user_id: HOLDER, module_name: 'invoice.settle', has_access: true }, { user_id: ADMIN, module_name: 'invoice.delete', has_access: true }, { user_id: STAFF, module_name: 'invoice.view', has_access: true },
    { user_id: OFFED, module_name: 'invoice.settle', has_access: false }];
  db.t.app_settings = [{ id: 's1', key: 'accounting_visibility_window', value: { window: 'custom', customFrom: '2026-06-01', customDays: null } }];
  db.t.accounting_customers = [{ id: 'cA', company_name: 'Alpha Demo Co' }, { id: 'cE', company_name: 'Nile Demo Trading' }];
  db.t.accounting_invoices = [
    { id: I_OPEN, invoice_number: 'S-1', release_number: '1002-9001', invoice_date: '2026-10-01', accounting_customer_id: 'cA', total_amount: 4200, wave_imported_paid: 0, balance_due: 4200, payment_status: 'unpaid', amount_paid: 0, approval_status: 'approved', record_status: 'active', currency: 'USD', settled_at: null },
    { id: I_PAID, invoice_number: 'S-2', invoice_date: '2026-10-02', accounting_customer_id: 'cA', total_amount: 1000, wave_imported_paid: 0, approval_status: 'approved', record_status: 'active', currency: 'USD', settled_at: null },
    { id: I_DRAFT, invoice_number: 'S-3', invoice_date: '2026-10-03', accounting_customer_id: 'cA', total_amount: 300, wave_imported_paid: 0, approval_status: 'draft', record_status: 'active', currency: 'USD', settled_at: null },
    { id: I_OLD, invoice_number: 'S-4', invoice_date: '2026-05-01', accounting_customer_id: 'cA', total_amount: 700, wave_imported_paid: 0, approval_status: 'approved', record_status: 'active', currency: 'USD', settled_at: null },
    { id: I_EGP, invoice_number: 'E-1', invoice_date: '2026-10-05', accounting_customer_id: 'cE', total_amount: 50000, wave_imported_paid: 0, approval_status: 'approved', record_status: 'active', currency: 'EGP', settled_at: null },
    { id: I_VOID, invoice_number: 'S-6', invoice_date: '2026-10-06', accounting_customer_id: 'cA', total_amount: 90, wave_imported_paid: 0, approval_status: 'approved', record_status: 'void', currency: 'USD', settled_at: null },
    { id: I_PART, invoice_number: 'S-7', invoice_date: '2026-10-07', accounting_customer_id: 'cA', total_amount: 2000, wave_imported_paid: 500, approval_status: 'approved', record_status: 'active', currency: 'USD', settled_at: null }];
  db.t.accounting_invoice_payments = [{ id: 'p1', accounting_invoice_id: I_PAID, amount: 1000, voided: false, sync_status: 'synced' }, { id: 'p2', accounting_invoice_id: I_OPEN, amount: 500, voided: true, sync_status: 'void' },
    { id: 'p3', accounting_invoice_id: I_PART, amount: 300, voided: false, sync_status: 'synced' }];
  db.t.accounting_invoices.forEach(function (r) { r.wave_business_id = USW0; });
  state.db = db; return db;
}
function call(who, body) { state.who = { userId: who }; return ROUTE.POST(new Request('http://x/api', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', authorization: 'Bearer t' } })).then(function (r) { return r.json().then(function (j) { j._status = r.status; return j; }); }); }
function inv(id) { return state.db.t.accounting_invoices.filter(function (r) { return r.id === id; })[0]; }
function hist() { return state.db.t.accounting_invoice_settlements || []; }
function audits() { return state.db.t.hub_audit_log || []; }

(async function () {
  fresh();
  var before = JSON.stringify(state.db.t.accounting_invoices.map(function (r) { return [r.total_amount, r.wave_imported_paid, r.balance_due, r.payment_status, r.amount_paid]; }));
  var g0 = await call(STAFF, { action: 'get', invoice_id: I_OPEN });
  check('2.1 a person without the switch asks: "can: false" and nothing else (no note, no amount, no history)', g0.ok === true && g0.can === false && !('history' in g0) && !('settled' in g0) && !('balance' in g0), g0);
  var gA = await call(ADMIN, { action: 'get', invoice_id: I_OPEN }); var gO = await call(OFFED, { action: 'get', invoice_id: I_OPEN });
  check('2.2 an admin with "Delete / void" but not this switch cannot; an OFF row stops it', gA.can === false && gO.can === false);
  var s0 = await call(STAFF, { action: 'settle', invoice_id: I_OPEN, amount: 4200, note: 'x' });
  var s0a = await call(ADMIN, { action: 'settle', invoice_id: I_OPEN, amount: 4200, note: 'x' });
  check('2.3 settling without the switch is refused (403) and nothing is written', s0._status === 403 && s0a._status === 403 && !inv(I_OPEN).settled_at && hist().length === 0, [s0, s0a]);
  var g1 = await call(HOLDER, { action: 'get', invoice_id: I_OPEN });
  check('2.4 the switch holder sees the balance the Hub works out (a voided payment does not count) and no settlement yet', g1.can === true && g1.balance === 4200 && g1.settled === null && g1.history.length === 0, g1);
  var bad = [await call(HOLDER, { action: 'settle', invoice_id: I_OPEN, amount: 4200, note: '  ' }), await call(HOLDER, { action: 'settle', invoice_id: I_OPEN, amount: 'lots', note: 'n' }),
    await call(HOLDER, { action: 'settle', invoice_id: I_OPEN, amount: 9999, note: 'n' }), await call(HOLDER, { action: 'settle', invoice_id: I_PAID, amount: 1, note: 'n' }),
    await call(HOLDER, { action: 'settle', invoice_id: I_DRAFT, amount: 1, note: 'n' }), await call(HOLDER, { action: 'settle', invoice_id: I_VOID, amount: 1, note: 'n' }),
    await call(HOLDER, { action: 'settle', invoice_id: 'nope', amount: 1, note: 'n' })];
  check('2.5 refused, nothing written: no note / not a number / above the invoice / fully paid / draft / void / not an invoice id',
    bad.map(function (b) { return b.code || b._status; }).join(',') === 'note,amount,amount_high,nothing_owed,draft,state,400' && hist().length === 0 && !state.db.t.accounting_invoices.some(function (r) { return r.settled_at; }), bad.map(function (b) { return b.code || b.error; }));
  var out = await call(HOLDER, { action: 'settle', invoice_id: I_OLD, amount: 700, note: 'n' });
  var gOld = await call(HOLDER, { action: 'get', invoice_id: I_OLD });
  check('2.6 an employee with the switch cannot settle an invoice dated before the history window (and gets no details of it)', out._status === 403 && out.code === 'window' && gOld.outside_window === true && !('history' in gOld));
  // Max 30 Dec 2026: "it should not be taken into consideration until you get that second approval from the super admin"
  var s1 = await call(HOLDER, { action: 'settle', invoice_id: I_OPEN, amount: '3,900.00', note: 'Agreed short pay with the buyer' });
  check('2.7 the switch holder only ASKS: the invoice is NOT marked settled', s1.ok === true && s1.action === 'settle' && s1.waiting === true && s1.settled_at === null && inv(I_OPEN).settled_at === null, s1);
  var w1 = await call(SUPER, { action: 'get', invoice_id: I_OPEN });
  var c1 = await call(SUPER, { action: 'confirm', invoice_id: I_OPEN, request_id: w1.waiting && w1.waiting.id });
  check('2.7b the super admin confirms: now it is marked settled', w1.confirms === true && !!w1.waiting && c1.ok === true && !!inv(I_OPEN).settled_at && inv(I_OPEN).settled_at === c1.settled_at, [w1, c1]);
  var after = JSON.stringify(state.db.t.accounting_invoices.map(function (r) { return [r.total_amount, r.wave_imported_paid, r.balance_due, r.payment_status, r.amount_paid]; }));
  check('2.8 NO money column changed on any invoice (total, Wave paid, balance due, payment status, amount paid) and no payment row was added — the books, Wave and the tax reports still show it open', after === before && state.db.t.accounting_invoice_payments.length === 3);
  var h1 = hist()[0]; var h1c = hist()[1];
  check('2.9 the history row holds the typed settle amount, the balance left then, the note, who asked; a second row holds who confirmed, with the same amount and note', hist().length === 2 && h1c.action === 'settle' && h1c.amount === 3900 && h1c.note === h1.note && h1c.actor_id === SUPER && h1.action === 'settle' && h1.amount === 3900 && h1.balance_at_time === 4200 && h1.note === 'Agreed short pay with the buyer' && h1.actor_id === HOLDER && h1.actor_name === 'Hana Holder' && h1.invoice_id === I_OPEN, h1);
  var a1 = audits().filter(function (a) { return a.action === 'invoice_settled'; });
  check('2.10 one audit line names the invoice — the amount and the note are NOT in it (they stay with the super admin and switch holders)', a1.length === 1 && a1[0].actor_id === SUPER && a1[0].entity_id === I_OPEN && JSON.stringify(a1[0].details).indexOf('3900') < 0 && JSON.stringify(a1[0].details).indexOf('short pay') < 0, a1);
  var twice = await call(SUPER, { action: 'settle', invoice_id: I_OPEN, amount: 1, note: 'again' });
  check('2.11 settling it a second time is refused; the first settlement stands', twice._status === 409 && twice.code === 'already' && hist().length === 2);
  var gS = await call(STAFF, { action: 'get', invoice_id: I_OPEN }); var gH = await call(SUPER, { action: 'get', invoice_id: I_OPEN });
  check('2.12 a regular person still gets nothing from the server; the super admin reads the note, the amount and who', gS.can === false && !('settled' in gS) && gH.can === true && gH.settled && gH.settled.detail.amount === 3900 && gH.settled.detail.note === 'Agreed short pay with the buyer' && gH.settled.detail.actor_name === 'Max Demo' && gH.settled.asked_by === 'Hana Holder', gH);
  var bS = await call(STAFF, { action: 'bucket' });
  check('2.13 the Settle bucket answers "can: false" to a regular person — no rows, no total', bS.ok === true && bS.can === false && !bS.rows && !bS.by_currency, bS);
  await call(SUPER, { action: 'settle', invoice_id: I_EGP, amount: 12000, note: 'Pound invoice agreed' });
  await call(SUPER, { action: 'settle', invoice_id: I_OLD, amount: 650, note: 'Old one' });
  var bM = await call(SUPER, { action: 'bucket' });
  var bME = await call(SUPER, { action: 'bucket', business: 'EG' });
  check('2.14b USA and Egypt are two buckets, never one list or one total (Max 11 Dec, board rule 8): the Egypt bucket holds only the pound invoice', bME.ok === true && bME.business === 'EG' && bME.count === 1 && bME.by_currency.EGP.total === 12000 && !bME.by_currency.USD && bME.rows.length === 1 && bME.rows[0].invoice_number === 'E-1', bME);
  check('2.14 the super admin\'s USA Settle bucket: every settled USA invoice with its typed amount, and NO Egypt invoice in it', bM.ok === true && bM.business === 'US' && bM.count === 2 && bM.by_currency.USD.total === 4550 && bM.by_currency.USD.count === 2 && !bM.by_currency.EGP && !bM.rows.some(function (r) { return r.invoice_number === 'E-1'; }) && bM.rows.some(function (r) { return r.invoice_number === 'S-1' && r.customer === 'Alpha Demo Co' && r.amount === 3900 && r.balance_at_time === 4200 && r.release_number === '1002-9001'; }), bM);
  var bH = await call(HOLDER, { action: 'bucket' });
  check('2.15 a switch holder sees the USA bucket too, but only invoices in the history window (the May invoice is left out)', bH.ok === true && bH.count === 1 && bH.by_currency.USD.total === 3900 && bH.window_floor === '2026-06-01', bH);
  var bHE = await call(HOLDER, { action: 'bucket', business: 'EG' }); var gHE = await call(HOLDER, { action: 'get', invoice_id: I_EGP }); var uHE = await call(HOLDER, { action: 'undo', invoice_id: I_EGP, note: 'x' });
  check('2.15b Egypt needs the Egypt Treasury permission (Max 9 Dec): a switch holder without it gets no Egypt bucket, no Egypt note or amount, and cannot change an Egypt settlement', bHE.egypt_refused === true && bHE.count === 0 && bHE.rows.length === 0 && gHE.egypt_refused === true && !('history' in gHE) && uHE._status === 403 && uHE.code === 'egypt' && !!inv(I_EGP).settled_at, [bHE, gHE, uHE]);
  state.db.t.module_permissions.push({ user_id: HOLDER, module_name: 'Treasury', has_access: true });
  var bHT = await call(HOLDER, { action: 'bucket', business: 'EG' });
  state.db.t.module_permissions = state.db.t.module_permissions.filter(function (p) { return p.module_name !== 'Treasury'; });
  check('2.15c ... with the Treasury permission ON, the same person sees the Egypt bucket (still apart from the USA one)', bHT.ok === true && !bHT.egypt_refused && bHT.business === 'EG' && bHT.count === 1 && bHT.by_currency.EGP.total === 12000, bHT);
  // ── 2c. Codex 13:22 + board rule 8: company separation is not currency separation — Egypt can invoice in US dollars too ──
  var I_EGU = U(109), I_EGT = U(110);
  state.db.t.accounting_customers.push({ id: 'cT', company_name: 'Delta Egypt Demo', business_tag: 'egypt' });
  state.db.t.accounting_invoices.push({ id: I_EGU, invoice_number: 'E-2', invoice_date: '2026-10-08', accounting_customer_id: 'cE', total_amount: 900, wave_imported_paid: 0, approval_status: 'approved', record_status: 'active', currency: 'USD', wave_business_id: 'kandil-demo', settled_at: null },
    { id: I_EGT, invoice_number: 'E-3', invoice_date: '2026-10-09', accounting_customer_id: 'cT', total_amount: 300, wave_imported_paid: 0, approval_status: 'approved', record_status: 'active', currency: 'USD', settled_at: null });
  var usBefore = await call(SUPER, { action: 'bucket' });
  var hEgu = await call(HOLDER, { action: 'settle', invoice_id: I_EGU, amount: 900, note: 'not mine to settle' });
  var hEgt = await call(HOLDER, { action: 'settle', invoice_id: I_EGT, amount: 300, note: 'not mine to settle' });
  check('2.16a a switch holder WITHOUT Egypt Treasury cannot settle an Egypt invoice in US dollars — by its Wave business or by its customer\'s Egypt tag — and nothing is written', hEgu._status === 403 && hEgu.code === 'egypt' && hEgt._status === 403 && hEgt.code === 'egypt' && !inv(I_EGU).settled_at && !inv(I_EGT).settled_at && !hist().some(function (h) { return h.invoice_id === I_EGU || h.invoice_id === I_EGT; }), [hEgu, hEgt]);
  var sEgu = await call(SUPER, { action: 'settle', invoice_id: I_EGU, amount: 800, note: 'Egypt dollar invoice agreed' });
  var sEgt = await call(SUPER, { action: 'settle', invoice_id: I_EGT, amount: 250, note: 'Egypt-tagged customer agreed' });
  var usAfter = await call(SUPER, { action: 'bucket' }); var egAfter = await call(SUPER, { action: 'bucket', business: 'EG' });
  check('2.16b the two Egypt DOLLAR invoices go to the Egypt bucket only: the USA bucket (also in dollars) is exactly as before — same count, same dollar total, no Egypt row',
    sEgu.ok && sEgt.ok && usAfter.count === usBefore.count && usAfter.by_currency.USD.total === usBefore.by_currency.USD.total && !usAfter.rows.some(function (r) { return /^E-/.test(r.invoice_number); }), [usBefore.by_currency, usAfter.by_currency]);
  check('2.16c the Egypt bucket: E-1 (pounds) + E-2 and E-3 (dollars), each currency its own total, never added together; customer names of the Egypt side only',
    egAfter.business === 'EG' && egAfter.count === 3 && egAfter.by_currency.EGP.total === 12000 && egAfter.by_currency.USD.total === 1050 && egAfter.by_currency.USD.count === 2 && egAfter.rows.every(function (r) { return /^E-/.test(r.invoice_number); }) && egAfter.rows.some(function (r) { return r.invoice_number === 'E-3' && r.customer === 'Delta Egypt Demo'; }), egAfter);
  var hUs = await call(HOLDER, { action: 'bucket' }); var hEg = await call(HOLDER, { action: 'bucket', business: 'EG' }); var hGet = await call(HOLDER, { action: 'get', invoice_id: I_EGT }); var hUndo = await call(HOLDER, { action: 'undo', invoice_id: I_EGU, note: 'try' });
  check('2.16d the restricted switch holder: USA bucket without any Egypt row; Egypt bucket refused; no note / amount / history of an Egypt dollar invoice; cannot undo it',
    !hUs.rows.some(function (r) { return /^E-/.test(r.invoice_number); }) && hEg.egypt_refused === true && hEg.rows.length === 0 && hGet.egypt_refused === true && !('history' in hGet) && !('settled' in hGet) && hUndo._status === 403 && hUndo.code === 'egypt' && !!inv(I_EGU).settled_at, [hEg, hGet, hUndo]);
  state.db.t.module_permissions.push({ user_id: HOLDER, module_name: 'Treasury', has_access: true });
  var tGet = await call(HOLDER, { action: 'get', invoice_id: I_EGU }); var tUndo = await call(HOLDER, { action: 'undo', invoice_id: I_EGU, note: 'Customer paid the rest after all' }); var tEg = await call(HOLDER, { action: 'bucket', business: 'EG' });
  state.db.t.module_permissions = state.db.t.module_permissions.filter(function (p) { return p.module_name !== 'Treasury'; });
  check('2.16e with Egypt Treasury ON, the same person reads the Egypt note and amount, can undo it (history kept), and the Egypt bucket drops it',
    tGet.can === true && tGet.settled && tGet.settled.detail.amount === 800 && tUndo.ok === true && !inv(I_EGU).settled_at && hist().filter(function (h) { return h.invoice_id === I_EGU; }).map(function (h) { return h.action; }).join() === 'settle,undo' && tEg.count === 2 && tEg.by_currency.USD.total === 250, [tGet, tUndo, tEg]);
  var u0 = await call(HOLDER, { action: 'undo', invoice_id: I_OPEN, note: '' });
  var u0s = await call(STAFF, { action: 'undo', invoice_id: I_OPEN, note: 'x' });
  check('2.16 undo needs a reason, and the switch', u0._status === 409 && u0.code === 'note' && u0s._status === 403 && !!inv(I_OPEN).settled_at);
  var u1 = await call(HOLDER, { action: 'undo', invoice_id: I_OPEN, note: 'Customer paid after all' });
  check('2.17 undo takes the mark off; the rows before it are kept; the undo row carries the amount it takes out of the bucket', u1.ok === true && !inv(I_OPEN).settled_at && hist().filter(function (h) { return h.invoice_id === I_OPEN; }).length === 3 && hist().filter(function (h) { return h.action === 'undo' && h.invoice_id === I_OPEN; })[0].amount === 3900 && audits().some(function (a) { return a.action === 'invoice_settle_undone'; }), hist());
  var bU = await call(SUPER, { action: 'bucket' });
  check('2.18 after the undo the bucket no longer counts it', bU.by_currency.USD.total === 650 && bU.count === 1);
  var u2 = await call(HOLDER, { action: 'undo', invoice_id: I_OPEN, note: 'again' });
  check('2.19 undoing an invoice that is not settled is refused', u2._status === 409 && u2.code === 'not_settled');
  var s2 = await call(SUPER, { action: 'settle', invoice_id: I_PART, amount: 0, note: 'Written off by agreement' });
  check('2.20 a part-paid invoice can be settled with amount 0; its balance left (2000 − 500 Wave − 300 Hub = 1200) is recorded', s2.ok === true && hist().filter(function (h) { return h.invoice_id === I_PART; })[0].balance_at_time === 1200 && hist().filter(function (h) { return h.invoice_id === I_PART; })[0].amount === 0);
  // ── 2b. a failed history write: the answer must be TRUE (Codex 11 Dec 05:40) — never "nothing was changed" ──
  function hook(db, fn) { var orig = db.from; db.from = function (t) { var q = orig.call(db, t); var ex = q.exec; q.exec = function () { var r = fn(t, q, function () { return ex.call(q); }); return r === undefined ? ex.call(q) : r; }; return q; }; return function () { db.from = orig; }; }
  function rowsFor(id) { return hist().filter(function (h) { return h.invoice_id === id; }); }
  var n0 = rowsFor(I_OPEN).length;
  state.db.fail.accounting_invoice_settlements = { insert: 'disk full' };
  var sF = await call(SUPER, { action: 'settle', invoice_id: I_OPEN, amount: 10, note: 'try' });
  state.db.fail = {};
  check('2.21 history row not written, mark put back: "NOT marked settled (checked again just now)" — read back from the database, not assumed', sF._status === 500 && sF.code === 'not_saved' && sF.settled_at === null && /NOT marked settled \(checked again just now\)/.test(sF.error) && !/Nothing was changed/i.test(sF.error) && !inv(I_OPEN).settled_at && rowsFor(I_OPEN).length === n0, sF);
  var unhook = hook(state.db, function (t, q, run) { if (t === 'accounting_invoice_settlements' && q.op === 'insert') { run(); return { error: { message: 'connection reset' }, data: null }; } });
  var sL = await call(SUPER, { action: 'settle', invoice_id: I_OPEN, amount: 25, note: 'landed late' }); unhook();
  check('2.21b the history row WAS saved but its answer was lost: the server finds it, keeps the mark, says saved (one row, one audit line)', sL.ok === true && sL.recovered === true && !!inv(I_OPEN).settled_at && rowsFor(I_OPEN).filter(function (h) { return h.note === 'landed late'; }).length === 1 && audits().filter(function (a) { return a.action === 'invoice_settled' && a.entity_id === I_OPEN; }).length === 2, sL);
  state.db.fail.accounting_invoice_settlements = { insert: 'disk full' };
  var uF = await call(SUPER, { action: 'undo', invoice_id: I_OPEN, note: 'undo try' });
  state.db.fail = {};
  check('2.21c undo, history row not written, mark put back: "STILL marked settled (checked again just now)"', uF._status === 500 && uF.code === 'not_saved' && !!uF.settled_at && /STILL marked settled/.test(uF.error) && !!inv(I_OPEN).settled_at && !/Nothing was changed/i.test(uF.error), uF);
  state.db.fail.accounting_invoice_settlements = { insert: 'disk full' };
  unhook = hook(state.db, function (t, q) { if (t === 'accounting_invoices' && q.op === 'update' && q.patch && q.patch.settled_at) { return { error: { message: 'timeout' }, data: null }; } });
  var uF2 = await call(SUPER, { action: 'undo', invoice_id: I_OPEN, note: 'undo try 2' }); unhook(); state.db.fail = {};
  check('2.21d undo, history row not written AND the mark could not be put back: NOT CONFIRMED, the invoice is no longer settled, said plainly', uF2._status === 500 && uF2.code === 'unconfirmed' && uF2.settled_at === null && /NOT CONFIRMED: the invoice is no longer marked settled, but the reason was not written/.test(uF2.error) && !inv(I_OPEN).settled_at, uF2);
  await call(SUPER, { action: 'settle', invoice_id: I_OPEN, amount: 30, note: 'again for undo' });
  unhook = hook(state.db, function (t, q, run) { if (t === 'accounting_invoice_settlements' && q.op === 'insert') { run(); return { error: { message: 'connection reset' }, data: null }; } });
  var uL = await call(SUPER, { action: 'undo', invoice_id: I_OPEN, note: 'undo landed late' }); unhook();
  check('2.21e undo row WAS saved but its answer was lost: found, the mark stays off, said saved', uL.ok === true && uL.recovered === true && !inv(I_OPEN).settled_at && rowsFor(I_OPEN).filter(function (h) { return h.note === 'undo landed late' && h.action === 'undo'; }).length === 1, uL);
  state.db.fail.accounting_invoice_settlements = { insert: 'disk full' };
  unhook = hook(state.db, function (t, q) { if (t === 'accounting_invoices' && q.op === 'update' && q.patch && q.patch.settled_at === null) { return { error: { message: 'timeout' }, data: null }; } });
  var sU = await call(SUPER, { action: 'settle', invoice_id: I_OPEN, amount: 40, note: 'half way' }); unhook(); state.db.fail = {};
  check('2.21f settle, history row not written AND the mark could not be taken off: NOT CONFIRMED, "still shows SETTLED, note and amount not saved", with what to do', sU._status === 500 && sU.code === 'unconfirmed' && !!sU.settled_at && /NOT CONFIRMED: the invoice still shows SETTLED, but its note and amount were not saved\. Open it again, press Undo/.test(sU.error) && !!inv(I_OPEN).settled_at, sU);
  var gHalf = await call(SUPER, { action: 'get', invoice_id: I_OPEN });
  check('2.21g after that, the box\'s read-back sees it settled WITHOUT its note and amount, and Undo still works', gHalf.can === true && gHalf.settled && gHalf.settled.settled_at === sU.settled_at && gHalf.settled.detail === null, gHalf);
  var uFix = await call(SUPER, { action: 'undo', invoice_id: I_OPEN, note: 'clean up the half-way settle' });
  check('2.21h ... Undo takes the half-way mark off and is written in the history', uFix.ok === true && !inv(I_OPEN).settled_at && rowsFor(I_OPEN).some(function (h) { return h.note === 'clean up the half-way settle'; }));
  var phase = 0; state.db.fail.accounting_invoice_settlements = { insert: 'disk full' };
  unhook = hook(state.db, function (t, q) { if (t === 'accounting_invoice_settlements' && q.op === 'insert') { phase = 1; return undefined; } if (phase && t === 'accounting_invoices' && (q.op === 'update' || q.op === 'select')) { return { error: { message: 'timeout' }, data: null }; } });
  var sX = await call(SUPER, { action: 'settle', invoice_id: I_OPEN, amount: 50, note: 'blind' }); unhook(); state.db.fail = {};
  check('2.21i ... and when the invoice cannot even be read back: NOT CONFIRMED, "could not check the invoice again", never a guess', sX._status === 500 && sX.code === 'unconfirmed' && /NOT CONFIRMED: the server could not check the invoice again/.test(sX.error), sX);
  if (inv(I_OPEN).settled_at) { await call(SUPER, { action: 'undo', invoice_id: I_OPEN, note: 'clean up after the blind test' }); }
  state.db.fail.accounting_invoices = { update: 'timeout' };
  var sG = await call(SUPER, { action: 'settle', invoice_id: I_OPEN, amount: 5, note: 'first write fails' }); state.db.fail = {};
  check('2.21j a settle that breaks before anything is known answers "unconfirmed" ("Refresh and check"), so the box reads it back', sG._status === 500 && sG.code === 'unconfirmed' && /Refresh and check before trying again/.test(sG.error) && !inv(I_OPEN).settled_at, sG);
  var BX = require(path.join(root, 'src/components/InvoiceSettleBox.jsx'));
  check('2.21k the box: a lost or uncertain answer is read back; a plain refusal is shown as it is; a good answer refreshes',
    BX.settleAnswerKind(sU) === 'readback' && BX.settleAnswerKind(sX) === 'readback' && BX.settleAnswerKind(sG) === 'readback' && BX.settleAnswerKind(null) === 'readback' && BX.settleAnswerKind({ ok: false, unknown: true }) === 'readback'
    && BX.settleAnswerKind(sF) === 'message' && BX.settleAnswerKind(uF) === 'message' && BX.settleAnswerKind({ ok: false, code: 'note' }) === 'message' && BX.settleAnswerKind(sL) === 'done');
  var rbHalf = BX.readBackResult('lost', gHalf, false); var rbNone = BX.readBackResult('lost', await call(SUPER, { action: 'get', invoice_id: I_OPEN }), true); var rbFail = BX.readBackResult('lost', { ok: false }, true);
  var gOk = await call(SUPER, { action: 'get', invoice_id: I_EGP }); var rbOk = BX.readBackResult('lost', gOk, true);
  check('2.21l the box\'s read-back words, from REAL route answers: settled without note → "press Undo"; not settled → "You can try again"; cannot read → "open it again"; unchanged → no refresh',
    rbHalf.known && rbHalf.changed && rbHalf.settled_at === sU.settled_at && /^NOT CONFIRMED — lost Checked again: this invoice IS marked settled — but its note and amount are missing: press Undo/.test(rbHalf.text)
    && rbNone.known && rbNone.changed && rbNone.settled_at === null && /this invoice is NOT marked settled\. You can try again\./.test(rbNone.text)
    && !rbFail.known && !rbFail.changed && /Could not check it again: close this invoice, open it again/.test(rbFail.text)
    && rbOk.known && !rbOk.changed && /IS marked settled\.$/.test(rbOk.text), [rbHalf, rbNone, rbFail, rbOk]);
  var boxSrc = R('src/components/InvoiceSettleBox.jsx'); var routeSrc = R('src/app/api/accounting/invoice-settle/route.js');
  check('2.21m nowhere does the box or the route say "nothing was saved / nothing was changed" any more; a lost answer is read back',
    !/nothing was (saved|changed)/i.test(boxSrc.replace(/\/\/[^\n]*/g, '')) && !/nothing was changed/i.test(routeSrc.replace(/\/\/[^\n]*/g, '')) && (boxSrc.match(/\.catch\(function \(\) \{ return readBack\(/g) || []).length === 3 && /\.then\(answer\)/.test(boxSrc));
  check('2.21n the box writes the invoice\'s own currency (EGP 12,000.00 / $5.00), the same way as the Settle bucket card — no dollar sign typed in by hand',
    BX.settleMoney(12000, 'EGP') === 'EGP 12,000.00' && BX.settleMoney(5, 'USD') === '$5.00' && BX.settleMoney(5) === '$5.00' && BX.settleCurrencyLabel('EGP') === 'EGP'
    && !/\$\{fmt\(|'\$' \+ fmt\(|Settle amount \$|Settled \$/.test(boxSrc) && (boxSrc.match(/settleMoney\([^)]*, cur\)/g) || []).length >= 4);
  // before the SQL is run
  state.db.fail.accounting_invoices = { select: 'column accounting_invoices.settled_at does not exist' };
  var gM = await call(SUPER, { action: 'get', invoice_id: I_OPEN }); var sM = await call(SUPER, { action: 'settle', invoice_id: I_OPEN, amount: 1, note: 'n' });
  check('2.22 before the SQL is run: the box says the database update is needed; settling is refused with that message', gM.ok === true && gM.sql_missing === true && sM._status === 409 && sM.code === 'sql_missing' && /sql\/v55-83-invoice-settled\.sql/.test(sM.error), [gM, sM]);
  state.db.fail = {};
  var unk = await call(SUPER, { action: 'pay', invoice_id: I_OPEN });
  check('2.23 an unknown action is refused', unk._status === 400);

  // ── 3. the builders the screens use ──
  var LS = require(path.join(root, 'src/lib/invoice-list-status.js'));
  check('3.1 All Invoices / Invoices status: an unpaid or part-paid invoice marked settled is "settled" — its own group, not Open, not Paid; paid and draft are unchanged',
    LS.invoiceListStatus({ approval_status: 'approved', total_amount: 100, settled_at: 'x' }, 0) === 'settled' && LS.invoiceListStatus({ approval_status: 'approved', total_amount: 100, settled_at: 'x' }, 40) === 'settled'
    && LS.invoiceListStatus({ approval_status: 'approved', total_amount: 100, settled_at: 'x' }, 100) === 'paid' && LS.invoiceListStatus({ approval_status: 'draft', total_amount: 100, settled_at: 'x' }, 0) === 'draft'
    && LS.invoiceListGroup('settled') === 'settled' && LS.invoiceListStatus({ approval_status: 'approved', total_amount: 100 }, 0) === 'unpaid');
  var SL = require(path.join(root, 'src/lib/invoice-sort-late.js'));
  check('3.2 a settled invoice is never late / red, whatever its due date', SL.invoiceDaysLate({ due_date: '2026-01-01', settled_at: 'x' }, 500, '2026-12-11') === 0 && SL.invoiceDaysLate({ due_date: '2026-01-01' }, 500, '2026-12-11') > 0);
  var CO = require(path.join(root, 'src/lib/customers-overview.js')); var USW = require(path.join(root, 'src/lib/business-of.js')).US_WAVE_BUSINESS_ID;
  var coInv = [{ id: 1, invoice_number: 'N1', release_number: '1002-0001', accounting_customer_id: 'a', invoice_date: '2026-10-05', due_date: '2026-10-20', total_amount: 1000, wave_imported_paid: 0, currency: 'USD', record_status: 'active', approval_status: 'approved', wave_status: 'SENT', wave_business_id: USW, source: 'hub', settled_at: '2026-12-01T00:00:00Z' },
    { id: 2, invoice_number: 'N2', release_number: '1002-0002', accounting_customer_id: 'a', invoice_date: '2026-10-06', due_date: '2026-10-20', total_amount: 800, wave_imported_paid: 0, currency: 'USD', record_status: 'active', approval_status: 'approved', wave_status: 'SENT', wave_business_id: USW, source: 'hub' }];
  var coWh = [{ release_key: '10020001', arrival_date: '2026-11-01', section: 'main', superseded: false, in_latest_feed: true, flags: [] }, { release_key: '10020002', arrival_date: '2026-11-01', section: 'main', superseded: false, in_latest_feed: true, flags: [] }];
  var rep = CO.buildCustomersOverview({ invoices: coInv, payments: [], customers: [{ id: 'a', company_name: 'Alpha Demo Co' }], warehouse: coWh, from: '2026-10-01', to: '2026-10-31', today: '2026-12-11', floor: null, business: 'US' });
  var row = rep.rows[0]; var v1 = row.invoices.filter(function (v) { return v.id === 1; })[0]; var v2 = row.invoices.filter(function (v) { return v.id === 2; })[0];
  check('3.3 Customer Overview: the settled invoice is "settled", balance 0, not overdue, its arrival date is NOT red', v1.status === 'settled' && v1.balance === 0 && v1.days_overdue === 0 && v1.arrived === true && v1.arrival_red === false && v1.settled === true, v1);
  check('3.4 Customer Overview: Still owed / overdue / "arrived, not paid" count only the other invoice; invoiced is unchanged', row.owed === 800 && row.overdue === 800 && row.arrived_unpaid === 1 && row.open_count === 1 && row.settled_count === 1 && row.invoiced === 1800 && v2.arrival_red === true, row);
  check('3.5 Customer Overview colour: teal for a settled invoice', CO.invoiceTone(v1) === 'settled' && CO.invoiceTone(v2) === '');
  var OL = require(path.join(root, 'src/lib/order-lifecycle.js'));
  var cA = OL.closureCheck({ status: 'shipped' }, [], { state: 'current', current: [{ number: 'S-1', total: 1000, paid: 0, settled: true }] }, [], true, [], null);
  var cB = OL.closureCheck({ status: 'shipped' }, [], { state: 'current', current: [{ number: 'S-1', total: 1000, paid: 0 }] }, [], true, [], null);
  check('3.6 warehouse order close: a settled invoice does not hold the order open; an unpaid one still does', !cA.missing.some(function (m) { return /not fully paid/.test(m); }) && cB.missing.some(function (m) { return /S-1 not fully paid/.test(m); }), [cA, cB]);

  // ── 4. the box in the invoice pop-up, rendered ──
  var React = require('react'); global.React = React; var RS = require('react-dom/server');
  var Box = require(path.join(root, 'src/components/InvoiceSettleBox.jsx')).default;
  var hSet = RS.renderToStaticMarkup(React.createElement(Box, { invoice: { id: I_OPEN, approval_status: 'approved', settled_at: '2026-12-11T10:00:00Z' }, open: 4200 }));
  var hOpen = RS.renderToStaticMarkup(React.createElement(Box, { invoice: { id: I_OPEN, approval_status: 'approved', settled_at: null }, open: 4200 }));
  check('4.1 everyone sees "SETTLED <date> — Balance 0 as per settlement" in teal; before the server says who may see more, no note, no amount, no Settle form', /SETTLED 2026-12-11/.test(hSet) && hSet.indexOf('Balance 0 as per settlement') >= 0 && hSet.indexOf('#ccfbf1') >= 0 && hSet.indexOf('Settle amount') < 0 && hSet.indexOf('Undo') < 0 && hOpen.indexOf('Settled?') < 0, hSet);

  // ── 5. where it shows, where it is left out, what is NOT touched (source checks) ──
  var peek = R('src/components/InvoicePeek.jsx');
  check('5.1 the invoice pop-up (used by every screen) shows the box and "Balance 0 as per settlement" in place of the balance', /<InvoiceSettleBox invoice=\{d\.inv\} open=\{d\.open\}/.test(peek) && /isInvoiceSettled\(d\.inv\)\n\s*\? <span[^\n]*SETTLED_BALANCE_TEXT/.test(peek));
  var bb = R('src/components/BusinessBooksTab.jsx');
  check('5.2 All Invoices: SETTLED status in teal, balance 0, out of Open and Still open, its own Settled filter; the copied status rule is unchanged',
    /var settled = isInvoiceSettled\(i\) && \(st === 'UNPAID' \|\| st === 'PARTIAL'\);\n\s*if \(settled\) \{ st = 'SETTLED'; cOpen -= 1; cSettled \+= 1; \}/.test(bb) && bb.indexOf('if (bal > 0.005 && !settled) { tOpen = r2(tOpen + bal); }') >= 0
    && bb.indexOf('balance: settled ? 0 : bal, settled: settled,') >= 0 && bb.indexOf("if (statusFilter === 'settled') { return r.status === 'SETTLED'; }") >= 0 && bb.indexOf("['settled', 'Settled']") >= 0
    && bb.indexOf("    else { st = 'UNPAID'; cOpen += 1; }") >= 0);
  var ai = R('src/components/AccountingInvoicesTab.jsx');
  check('5.3 Invoices list + its detail view + the PRINTED invoice: settled, balance due 0; the print never carries the note or the settle amount',
    ai.indexOf('fmt(settledOpen(row, rc.balance))') >= 0 && ai.indexOf("'0.00 — as per settlement'") >= 0 && ai.indexOf('<InvoiceSettleBox invoice={viewing} open={vc.balance}') >= 0
    && ai.indexOf("Balance due (as per settlement)") >= 0 && !/paidRows = [^;]*(settled_note|\.note\b|amount_settled)/.test(ai) && ai.indexOf('balance: settledOpen(r, c.balance)') >= 0);
  var dash = R('src/components/AccountingDashboard.jsx');
  check('5.4 Accounting Dashboard: out of Open AR / Overdue AR / customer balances; the Settle bucket card only for the super admin and switch holders', dash.indexOf('if (ob > 0.005 && isInvoiceSettled(i)) { return; }') >= 0 && dash.indexOf("{canSettleInvoices(isSuperAdmin, modulePerms) && <SettleBucketCard business={biz} currency={d.activeCur || (biz === 'EG' ? 'EGP' : 'USD')} />}") >= 0);
  var led = R('src/components/CustomerLedger.jsx');
  check('5.5 customer statement (screen, CSV, print): a "Settled — nothing more due" line takes the rest off, so Balance due does not show it as owed',
    led.indexOf("type: 'Settled', ref: i.invoice_number || '', desc: 'Settled — nothing more due', debit: 0, credit: leftS") >= 0 && led.indexOf('if (bal > 0.005 && isInvoiceSettled(i)) { s.settledValue += bal; s.settledCount += 1; bal = 0; }') >= 0 && led.indexOf("'<div class=\"sum\" style=\"margin-top:12px\"><b>Balance due: ' + tot(summary.balance, currency)") >= 0);
  var hist2 = R('src/components/AccountingCustomerHistory.jsx');
  check('5.6 customer A/R history: balance 0, SETTLED chip, not open, not overdue — and counted as Settled, NOT as Paid (Codex 11 Dec 05:30); the paid amounts are the recorded payments',
    hist2.indexOf('var settledNow = bal > 0.0001 && isInvoiceSettled(i); if (settledNow) { bal = 0; }') >= 0 && hist2.indexOf('      if (settledNow) s.settledCount++;\n      else if (bal <= 0.0001) s.paidCount++;') >= 0
    && hist2.indexOf('s.invoiced += total; s.waveePaid += wave; s.hubPaid += hub; s.open += bal;') >= 0 && hist2.indexOf('Settled: {sum.settledCount}') >= 0
    && hist2.indexOf("if (bal > 0.0001 && isInvoiceSettled(i)) { b.settled = (b.settled || 0) + 1; }") >= 0 && hist2.indexOf('SETTLED</span>') >= 0);
  var rem = R('src/app/api/accounting/reminders/route.js'); var arr = R('src/lib/arrival-reminders-server.js'); var arrR = R('src/app/api/accounting/arrival-reminders/route.js');
  check('5.7 never chased: no late-payment reminder for a settled invoice; the settled column is read for both reminder kinds (the arrival reminder is tested by behaviour in part 6)', rem.indexOf('if (isInvoiceSettled(inv)) { return; }') >= 0 && arr.indexOf("' marked Settled — balance 0 as per settlement, this money is no longer chased.'") >= 0 && /select\(REM_COLS \+ ', settled_at'\)/.test(arrR) && /select\(LATE_COLS \+ ', settled_at'\)/.test(rem));
  var bills = R('src/app/api/accounting/bills/route.js');
  check('5.8 cash flow and cash forecast leave settled invoices out (no cash is coming); deposit matching still lists them (a real bank line may come)',
    bills.indexOf("var openInvs = (await loadOpenUsInvoices(db)).filter(function (v) { return !v.settled; });") >= 0 && bills.indexOf("var allOpenF = (await loadOpenUsInvoices(db)).filter(function (v) { return !v.settled; });") >= 0
    && bills.indexOf('var openListQ = await loadOpenUsInvoices(db);') >= 0 && bills.indexOf('var openDm = await loadOpenUsInvoices(db);') >= 0);
  var ps = bills.substring(bills.indexOf("if (action === 'period_stats') {"), bills.indexOf("if (action === 'period_stats') {") + 6000);
  check('5.9 OFFICIAL figures untouched — period stats (the tax report source), the Tax pack, Profitability / profit, the Wave import',
    ps.indexOf('settled') < 0 && R('src/lib/tax-pack-server.js').indexOf('settled') < 0 && R('src/lib/tax-pack-reports.js').indexOf('settled') < 0
    && R('src/lib/profitability-cash-flow.js').indexOf('settled_at') < 0 && R('src/lib/customer-balances.js').indexOf('settled_at') < 0 && R('src/app/api/wave/import-invoices/route.js').indexOf('settled_at') < 0);
  var om = R('src/app/api/accounting/order-monitor/route.js'); var co = R('src/app/api/accounting/customers-overview/route.js'); var rc = R('src/app/api/reconcile/nexttrade/route.js');
  check('5.10 every server list that names its columns reads settled_at, and falls back to the old list until the SQL is run (screens keep working)',
    /catch \(eSet\) \{ if \(!isSettleSqlMissing\(eSet\)\) \{ throw eSet; \} invSettledCol = false;/.test(om) && om.indexOf('settled: isInvoiceSettled(i),') >= 0
    && /if \(!isSettleSqlMissing\(eSet\)\) \{ throw eSet; \}\n\s*invoices = await fetchAll\(function \(\) \{ return db\.from\('accounting_invoices'\)\.select\(INV_COLS\)/.test(co)
    && rc.indexOf("try { return await fetchAll(function () { return buildQ(', settled_at'); }); }") >= 0 && (rc.match(/if \(isInvoiceSettled\(v\)\) \{ return; \}/g) || []).length === 2
    && /catch \(eSet\) \{\n\s*if \(!isSettleSqlMissing\(eSet\)\) \{ throw eSet; \}\n\s*invs = await fetchAll\(function \(\) \{ return db\.from\('accounting_invoices'\)\.select\(OPEN_INV_COLS\)/.test(bills));
  var sql = R('sql/v55-83-invoice-settled.sql');
  check('5.11 the SQL adds ONE column to the invoice, a never-changed history table closed to the browser, the guard, and puts invoice.settle on the 🔒 list (not run here)',
    /ADD COLUMN IF NOT EXISTS settled_at timestamptz;/.test(sql) && !/ADD COLUMN IF NOT EXISTS settled_(note|by|balance)/.test(sql) && /amount numeric NOT NULL CHECK \(amount >= 0\)/.test(sql) && /REVOKE ALL ON public\.accounting_invoice_settlements FROM anon, authenticated;/.test(sql)
    && /'accountant\.categories_edit\.rtm', 'invoice\.settle'\)/.test(sql) && !/\bDROP TABLE\b|\bDROP COLUMN\b|\bDELETE FROM\b|\bTRUNCATE (TABLE )?public\.|\bUPDATE public\.accounting_invoices\b/i.test(sql.replace(/--[^\n]*/g, '')));
  var perm = R('src/lib/server-permissions.js'); var bap = R('src/components/BankingAccessPanel.jsx'); var st = R('src/components/SettingsTab.jsx');
  check('5.12 the switch is shown in Settings (Banking & Accounting Access) and is a 🔒 super-admin-only switch everywhere', /'invoice\.settle'/.test(perm.substring(perm.indexOf('SENSITIVE_PERMS'), perm.indexOf('SENSITIVE_PERMS') + 1500)) && /key: 'invoice\.settle', label: 'Mark invoices settled 🔒'/.test(bap) && st.indexOf("'invoice.settle'") >= 0);

  function r2t(x) { return Math.round((Number(x) || 0) * 100) / 100; }
  // ── 6. arrival reminders: a settled invoice never stops the reminder for an OWED invoice on the same release (Codex 11 Dec 05:30) ──
  // the REAL buildReminderRows on a made-up warehouse feed; no mail, no database
  var AR = require(path.join(root, 'src/lib/arrival-reminders-server.js')); var AL = require(path.join(root, 'src/lib/arrival-reminders.js'));
  var USW2 = require(path.join(root, 'src/lib/business-of.js')).US_WAVE_BUSINESS_ID;
  var T0 = AL.todayInNewYork(); function plusD(n) { var m = /^(\d+)-(\d+)-(\d+)/.exec(T0); return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + n)).toISOString().substring(0, 10); }
  var rFeed = { ok: true, orders: [{ id: 501, release_number: '1002-7001', customer_id: 501, customer_name: 'Alpha Demo Co', warehouse_id: 1, warehouse_name: 'USA', status: 'shipped', country: 'Guatemala', container: 'CONT501', order_closed: 0, is_draft: 0, in_house_order: 0, payment_made: 0 }],
    requirements: [{ id: 5010, order_id: 501, order_status: 'shipping_in_process', arrival_date: plusD(10), updated_at: '2026-11-01 10:00:00' }] };
  var rCust = [{ id: 'cA', company_name: 'Alpha Demo Co', contact_name: 'Ana Demo', email: 'ana@alpha.example', correspondence_language: 'en', business_tag: null }];
  function rInv(id, total, o) { return Object.assign({ id: id, invoice_number: 'R-' + id, release_number: '1002-7001', accounting_customer_id: 'cA', invoice_date: '2026-10-01', due_date: '2026-10-31', total_amount: total, wave_imported_paid: 0, currency: 'USD', record_status: 'active', approval_status: 'approved', wave_status: 'SENT', wave_business_id: USW2, source: 'hub' }, o || {}); }
  function rRow(invs, o) { return AR.buildReminderRows(Object.assign({ feed: rFeed, invoices: invs, payments: [], customers: rCust, log: [], today: T0, floor: null }, o || {})).rows[0]; }
  var SET = { settled_at: '2026-12-10T10:00:00Z' };
  var one = rRow([rInv('a1', 800)]);
  check('6.1 baseline (Codex probe): one owed invoice of 800 → asks for 800, nothing blocks it', one && one.fields.remaining === 800 && one.blocks.length === 0 && one.invoices.length === 1, one && { b: one.blocks, f: one.fields });
  var mix = rRow([rInv('a1', 800), rInv('a2', 1000, SET)]);
  check('6.2 owed 800 + SETTLED 1000 on the same release → still asks for 800 (not 1,800), is NOT blocked, attaches only the owed invoice', mix.fields.remaining === 800 && mix.fields.total === 800 && mix.blocks.length === 0 && mix.invoices.map(function (i) { return i.id; }).join() === 'a1' && mix.settled_invoices.join() === 'R-a2' && !mix.paid_in_full, mix && { b: mix.blocks, f: mix.fields, inv: mix.invoices });
  check('6.3 ... a person checks it before it goes: the warning names the settled invoice and says the message asks only for the owed one (so the morning automatic send waits for a person)', mix.warnings.some(function (w) { return /Invoice R-a2 is marked Settled — balance 0 as per settlement, this money is no longer chased\. It is left out of the amounts and the attached invoices: this message asks only for R-a1\./.test(w); }) && mix.auto && mix.auto.eligible === false, mix.warnings);
  var dMix = AL.composeReminder('en', mix.phase, mix.fields);
  check('6.3b ... and the message itself states 800 and never the settled 1,000 or 1,800', dMix.ok && /800\.00/.test(dMix.body) && !/1,800|1800|1,000\.00/.test(dMix.body), dMix.body);
  var all = rRow([rInv('a1', 800, SET), rInv('a2', 1000, SET)]);
  check('6.4 EVERY invoice on the release settled → nothing to ask for: blocked with the reason, no amounts, nothing attached, never sent', all.blocks[0] === 'Invoice R-a1, R-a2 are marked Settled — balance 0 as per settlement, this money is no longer chased.' && all.fields.remaining === null && all.invoices.length === 0 && all.auto.eligible === false, all && all.blocks);
  var paidMix = AR.buildReminderRows({ feed: rFeed, invoices: [rInv('a1', 800), rInv('a2', 1000, SET)], payments: [{ id: 'p1', accounting_invoice_id: 'a1', amount: 800, payment_date: '2026-10-15', voided: false, sync_status: 'synced' }], customers: rCust, log: [], today: T0, floor: null }).rows[0];
  check('6.5 the owed invoice paid in full + the other settled → the order counts as paid (nothing to ask for)', paidMix.paid_in_full === true && paidMix.blocks.some(function (b) { return /paid in full/.test(b); }), paidMix && paidMix.blocks);
  var pre = rRow([rInv('a1', 800), rInv('a3', 500)]); var post = rRow([rInv('a1', 800), rInv('a3', 500, SET)]); var post2 = rRow([rInv('a1', 800, SET), rInv('a3', 500, SET)]);
  var dPre = AL.composeReminder('en', pre.phase, pre.fields); var dPost = AL.composeReminder('en', post.phase, post.fields);
  check('6.6 settled AFTER the preview: the amount, the text and the attached invoices change (the send refuses a changed draft); settling the last owed invoice blocks the send',
    pre.fields.remaining === 1300 && post.fields.remaining === 800 && dPre.body !== dPost.body && JSON.stringify(pre.invoices) !== JSON.stringify(post.invoices) && post2.blocks.length === 1 && /marked Settled/.test(post2.blocks[0]));
  var arRoute = R('src/app/api/accounting/arrival-reminders/route.js');
  check('6.7 ... the existing send safeguards are unchanged: rows re-built at send, a row with a block refused, a changed draft refused, attachments from the current row',
    arRoute.indexOf("if (row.blocks.length) { return bad('This reminder cannot be sent: ' + row.blocks.join(' '), 409, { blocks: row.blocks }); }") >= 0 && arRoute.indexOf('String(body.draft_hash) !== dS.draft_hash') >= 0 && arRoute.indexOf('var att = await buildInvoiceAttachments(db, row.invoices.map(function (x) { return x.id; }));') >= 0);
  var gEg = rRow([rInv('a1', 800), rInv('a2', 1000, Object.assign({ wave_business_id: 'kandil-demo', currency: 'EGP' }, SET))]);
  var gOld = rRow([rInv('a1', 800), rInv('a2', 1000, Object.assign({ invoice_date: '2026-03-01' }, SET))]);
  var gWin = rRow([rInv('a1', 800), rInv('a2', 1000, SET)], { floor: '2026-11-01' });
  check('6.8 the other gates still look at EVERY invoice of the release, settled ones too: another business (Egypt), before April 2026, the history window',
    gEg.blocks.some(function (b) { return /not a KTC USA invoice \(R-a2\)/.test(b); }) && gOld.blocks.some(function (b) { return /dated before 1 April 2026 \(R-a2\)/.test(b); }) && gWin.limited === true && gWin.invoices.length === 0 && gWin.settled_invoices.length === 0 && gWin.fields.remaining === null, [gEg.blocks, gOld.blocks, gWin.blocks]);

  // ── 7. Max 11 Dec 13:20: "a card that I can enter a settled amount that is outside of the tax reporting ... and that amount is added to this card" ──
  var I_NEW = U(108);
  state.db.t.accounting_invoices.push({ id: I_NEW, invoice_number: 'S-8', release_number: '1002-9008', invoice_date: '2026-11-02', accounting_customer_id: 'cA', total_amount: 600, wave_imported_paid: 0, approval_status: 'approved', record_status: 'active', currency: 'USD', wave_business_id: USW0, settled_at: null });
  var bk0 = await call(SUPER, { action: 'bucket' });
  var sNew = await call(SUPER, { action: 'settle', invoice_id: I_NEW, amount: '450', note: 'Agreed 450 with the buyer' });
  var bk1 = await call(SUPER, { action: 'bucket' });
  check('7.1 the amount typed when settling (450, not the 600 balance) is ADDED to the Settle bucket card: total +450, count +1, the row shows it with the note',
    sNew.ok === true && r2t(bk1.by_currency.USD.total - bk0.by_currency.USD.total) === 450 && bk1.by_currency.USD.count === bk0.by_currency.USD.count + 1 && bk1.rows.some(function (r) { return r.invoice_number === 'S-8' && r.amount === 450 && r.balance_at_time === 600 && r.note === 'Agreed 450 with the buyer'; }), [bk0.by_currency, bk1.by_currency]);
  var newRow = inv(I_NEW);
  check('7.2 ... and the invoice itself is not touched: total 600, nothing paid, no payment row — the books, Wave and the tax reports still see 600 open', newRow.total_amount === 600 && newRow.wave_imported_paid === 0 && !state.db.t.accounting_invoice_payments.some(function (p) { return p.accounting_invoice_id === I_NEW; }));
  var srcFiles = []; (function walk(d) { fs.readdirSync(d).forEach(function (n) { var p = path.join(d, n); if (fs.statSync(p).isDirectory()) { walk(p); } else if (/\.(js|jsx|mjs|ts|tsx)$/.test(n)) { srcFiles.push(p); } }); })(path.join(root, 'src'));
  var readers = srcFiles.filter(function (p) { return fs.readFileSync(p, 'utf8').indexOf('accounting_invoice_settlements') >= 0; }).map(function (p) { return path.relative(root, p).replace(/\\/g, '/'); }).sort();
  check('7.3 the settle amounts live in ONE table that only the settle route reads — no tax pack, P&L, period stats, profitability, books or Wave code reads it (all ' + srcFiles.length + ' source files searched)',
    JSON.stringify(readers) === JSON.stringify(['src/app/api/accounting/invoice-settle/route.js', 'src/lib/invoice-settled.js']), readers);
  var dashSrc = R('src/components/AccountingDashboard.jsx');
  check('7.4 the card is on the Accounting Dashboard for the super admin and switch holders — also for a switch holder who may not see the rest of the dashboard',
    dashSrc.indexOf("{canSettleInvoices(isSuperAdmin, modulePerms) && <SettleBucketCard business={biz} currency={d.activeCur || (biz === 'EG' ? 'EGP' : 'USD')} />}") >= 0 && /if \(!anyAccess\) return <div className="p-3"><RestrictedNotice [^\n]*\{canSettleInvoices\(isSuperAdmin, modulePerms\) && <div className="mt-2" style=\{\{ maxWidth: 360 \}\}><SettleBucketCard business="US" currency="USD" \/><\/div>\}<\/div>;/.test(dashSrc));
  var peekSrc = R('src/components/InvoicePeek.jsx');
  check('7.5 the invoice pop-up keeps the SAME invoice on screen while it reloads after a settle / undo, so the box and its message stay; another invoice clears first',
    peekSrc.indexOf('setD(function (old) { return old && old.inv && old.inv.id === invoiceId ? old : null; }); setErr(null);') >= 0);

  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  if (failN) { process.exit(1); }
})().catch(function (e) { console.log('  ✗ FAIL: crashed: ' + (e && e.stack || e)); process.exit(1); });

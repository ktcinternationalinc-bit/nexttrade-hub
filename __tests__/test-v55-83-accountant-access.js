// Accountant access (Max, 5 Dec 2026: "let the accountant look at the bank transactions as well as reports and all that stuff. And
// categorizations. And it should be some sort of settings that I can set for each user who's an accountant.")
// PROVES, on the REAL route /api/accounting/accountant (sign-in service and database are in-memory stand-ins; no network, no live data):
//   1. switch × company: each of Bank transactions / Categories / Change categories, switched on for ONE company, opens exactly that
//      area for exactly that company — every other company and area is refused (403) by the server;
//   2. bank lines: only the company's own lines (never Egypt / another company), private accounts and payroll lines left out, the
//      visibility window applied (the super admin is never limited), payroll shown only with "Tax pack: payroll";
//   3. a category change touches ONE line: KTC = classification only (+ audit), Nextrade / RTM = the company books' categorize step;
//      refused for another company's line, pending / duplicate / transfer / private lines, a stale screen, payroll, inactive categories;
//   4. the switches are sensitive (super admin only, no role grants them), the accountant role counts them, the Settings grid and the
//      /tax-pack tabs use them; reports keep their own switches and the window switch point for reports is OFF.
var fs = require('fs');
var path = require('path');
var Module = require('module');
require('sucrase/register');

var ROOT = path.join(__dirname, '..');
var pass = 0, fail = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 700) : '')); } }
function read(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }

var AUTH_A = '11111111-2222-4333-8444-555555555555'; var PROF = '66666666-7777-4888-8999-aaaaaaaaaaaa';
var AUTH_S = '22222222-3333-4444-8555-666666666666'; var SUPER = '77777777-8888-4999-8aaa-bbbbbbbbbbbb';
var TOKEN_A = 'eyJhbGciOiJIUzI1NiJ9.YWNjb3VudGFudA.sig-acct'; var TOKEN_S = 'eyJhbGciOiJIUzI1NiJ9.c3VwZXI.sig-super';
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-test';
process.env.HUB_SUPER_ADMIN_AUTH_USER_IDS = AUTH_S;

var US = 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk';
var EGYPT = 'QnVzaW5lc3M6ZWd5cHQtZWd5cHQtZWd5cHQ';
function uid(n) { return 'aaaaaaaa-0000-4000-8000-' + ('000000000000' + n).slice(-12); }
var L = { k1: uid(1), k2: uid(2), k3: uid(3), k0: uid(4), kp: uid(5), kt: uid(6), n1: uid(11), n2: uid(12), r1: uid(21), e1: uid(31), kd: uid(7) };

function fixture() {
  return {
    users: [{ id: PROF, role: 'accountant' }, { id: SUPER, role: 'super_admin' }],
    module_permissions: [],
    financial_visibility_permissions: [],
    app_settings: [{ key: 'accounting_visibility_window', value: { window: 'custom', customDays: null, customFrom: '2022-03-01' } }],
    company_categories: [
      { id: 'c1', key: 'freight', label: 'Freight', kind: 'expense', is_payroll: false, active: true, company_id: 'NEXTRADE_BOOKS', direction: 'any' },
      { id: 'c2', key: 'staff', label: 'Warehouse staff', kind: 'expense', is_payroll: true, active: true, company_id: 'NEXTRADE_BOOKS', direction: 'any' },
      { id: 'c3', key: 'rent', label: 'Rent', kind: 'expense', is_payroll: false, active: true, company_id: 'RTM_BOOKS', direction: 'any' },
      { id: 'c4', key: 'old', label: 'Old', kind: 'expense', is_payroll: false, active: false, company_id: 'RTM_BOOKS', direction: 'any' }],
    expense_categories: [{ key: 'office', label: 'Office', kind: 'expense', active: true }, { key: 'travel', label: 'Travel', kind: 'expense', active: true },
      { key: 'payroll_tax', label: 'Payroll taxes', kind: 'expense', active: true }],
    plaid_accounts: [{ plaid_account_id: 'acc-k', name: 'Chase', mask: '3774', wave_business_id: US, is_private: false },
      { plaid_account_id: 'acc-kp', name: 'Private', mask: '0001', wave_business_id: US, is_private: true },
      { plaid_account_id: 'acc-n', name: 'Nextrade BoA', mask: '1111', wave_business_id: 'NEXTRADE_BOOKS', is_private: false },
      { plaid_account_id: 'acc-r', name: 'RTM Chase', mask: '9909', wave_business_id: 'RTM_BOOKS', is_private: false }],
    bank_transactions: [
      line(L.k1, US, 'acc-k', '2026-11-10', 'out', 120, 'STAPLES', { classification: 'office' }),
      line(L.k2, US, 'acc-kp', '2026-11-11', 'out', 50, 'PRIVATE DINNER', {}),
      line(L.k3, US, 'acc-k', '2026-11-12', 'out', 9000, 'ADP PAYROLL', {}),
      line(L.k0, US, 'acc-k', '2021-05-01', 'in', 10, 'OLD DEPOSIT', {}),
      line(L.kp, US, 'acc-k', '2026-11-13', 'out', 15, 'PENDING THING', { pending: true }),
      line(L.kt, US, 'acc-k', '2026-11-14', 'out', 500, 'TRANSFER TO SAVINGS', { transfer_group_id: 'tg1' }),
      line(L.kd, US, 'acc-k', '2026-11-15', 'out', 120, 'STAPLES DUP', { review_status: 'duplicate' }),
      line(L.n1, 'NEXTRADE_BOOKS', 'acc-n', '2026-11-10', 'out', 300, 'FEDEX FREIGHT', {}),
      line(L.n2, 'NEXTRADE_BOOKS', 'acc-n', '2026-11-11', 'out', 2000, 'WAREHOUSE STAFF', { company_category: 'staff' }),
      line(L.r1, 'RTM_BOOKS', 'acc-r', '2026-11-10', 'out', 800, 'LANDLORD', {}),
      line(L.e1, EGYPT, 'acc-e', '2026-11-10', 'in', 700, 'EGYPT SALE', {})],
    hub_audit_log: [],
  };
}
function line(id, biz, acc, date, dir, amt, name, extra) {
  return Object.assign({ id: id, wave_business_id: biz, account_id: acc, date: date, posted_date: date, direction: dir, amount_abs: amt, name: name, merchant_name: '',
    pending: false, review_status: null, company_category: null, company_category_source: null, classification: null, category_source: null, transfer_group_id: null }, extra);
}

var S; // the database state of one call
var FAULT = {}; // v55.83-AGX — a lost or refused database answer, injected for one call: { update: { error, commit }, categorize: { error, commit } }
var rpcCalls = [];
var currentAuth = null;
function val(r, c) { return r[c] === undefined ? null : r[c]; }
function builder(table) {
  var st = { filters: [], mode: 'select', patch: null, range: null, limit: null };
  var api = {
    select: function () {}, order: function () {}, or: function () {},
    eq: function (c, v) { st.filters.push(function (r) { return val(r, c) === v; }); },
    neq: function (c, v) { st.filters.push(function (r) { return val(r, c) !== v; }); },
    in: function (c, a) { st.filters.push(function (r) { return (a || []).indexOf(val(r, c)) >= 0; }); },
    is: function (c, v) { st.filters.push(function (r) { return val(r, c) === v; }); },
    gte: function (c, v) { st.filters.push(function (r) { return String(val(r, c)) >= String(v); }); },
    lte: function (c, v) { st.filters.push(function (r) { return String(val(r, c)) <= String(v); }); },
    not: function (c, op, v) { if (op === 'is') { st.filters.push(function (r) { return val(r, c) !== v; }); } },
    range: function (a, b) { st.range = [a, b]; }, limit: function (n) { st.limit = n; },
    update: function (p) { st.mode = 'update'; st.patch = p; },
    insert: function (row) { st.mode = 'insert'; st.patch = row; },
  };
  function rows() {
    var all = S[table] || [];
    var got = all.filter(function (r) { return st.filters.every(function (f) { return f(r); }); });
    if (st.mode === 'insert') { [].concat(st.patch).forEach(function (r0) { (S[table] = S[table] || []).push(Object.assign({}, r0)); }); return [].concat(st.patch); } // v55.83-AHI: a list of rows is many rows (as the database does)
    if (st.mode === 'update') { got.forEach(function (r) { Object.assign(r, st.patch); }); return got.map(function (r) { return Object.assign({}, r); }); }
    if (st.range) { got = got.slice(st.range[0], st.range[1] + 1); }
    if (st.limit) { got = got.slice(0, st.limit); }
    return got.map(function (r) { return Object.assign({}, r); });
  }
  var proxy = new Proxy({}, { get: function (t, k) {
    if (k === 'then') { return function (res, rej) {
      if (st.mode === 'update' && table === 'bank_transactions' && FAULT.update) { if (FAULT.update.commit) { rows(); } return Promise.resolve({ data: null, error: FAULT.update.error }).then(res, rej); }
      return Promise.resolve({ data: rows(), error: null }).then(res, rej); }; }
    if (k === 'maybeSingle' || k === 'single') { return function () { var r = rows(); return Promise.resolve({ data: r[0] || null, error: null }); }; }
    return function () { if (api[k]) { api[k].apply(null, arguments); } return proxy; };
  } });
  return proxy;
}
var fakeDb = {
  auth: { getUser: function (t) { var id = t === TOKEN_A ? AUTH_A : t === TOKEN_S ? AUTH_S : null; currentAuth = id; return Promise.resolve(id ? { data: { user: { id: id } }, error: null } : { data: { user: null }, error: { message: 'bad' } }); } },
  rpc: function (name, args) {
    rpcCalls.push({ name: name, args: args });
    if (name === 'bank_visibility_profile_for_identity') { return Promise.resolve({ data: [{ profile_id: args.p_auth_user_id === AUTH_S ? SUPER : PROF }], error: null }); }
    if (name === 'hub_company_books_installed') { return Promise.resolve({ data: true, error: null }); }
    if (name === 'hub_company_categorize' || name === 'hub_company_categorize_with_mapping') {
      if (FAULT.categorize) { if (FAULT.categorize.commit) { S.bank_transactions.forEach(function (r) { if (r.id === args.p.line_id) { r.company_category = args.p.category_key; } }); } return Promise.resolve({ data: null, error: FAULT.categorize.error }); }
      var p = args.p; S.bank_transactions.forEach(function (r) { if (r.id === p.line_id) { r.company_category = p.category_key; } });
      return Promise.resolve({ data: { action: 'none' }, error: null });
    }
    return Promise.resolve({ data: null, error: { code: 'PGRST202', message: 'no such function' } });
  },
  from: function (t) { return builder(t); },
};
var stubPath = path.join(__dirname, '.accountant-access-supabase-stub.js');
fs.writeFileSync(stubPath, 'module.exports = { createClient: function () { return global.__ACCT_FAKE_DB; } };\n');
global.__ACCT_FAKE_DB = fakeDb;
var origResolve = Module._resolveFilename;
Module._resolveFilename = function (request) { if (request === '@supabase/supabase-js') { return stubPath; } return origResolve.apply(this, arguments); };

var route = require('../src/app/api/accounting/accountant/route.js');
var AA = require('../src/lib/accountant-access.js');
var SP = require('../src/lib/server-permissions.js');
var fence = require('../src/lib/accountant-fence.js');

async function call(token, body, grants, role) {
  S = fixture(); rpcCalls = [];
  if (role) { S.users[0].role = role; }
  S.module_permissions = (grants || []).map(function (g) { return { user_id: PROF, module_name: g, has_access: true }; });
  var r = await route.POST(new Request('https://hub.test/api/accounting/accountant', { method: 'POST', body: JSON.stringify(body),
    headers: { authorization: 'Bearer ' + token, origin: 'https://hub.test', 'content-type': 'application/json' } }));
  var j = await r.json();
  return { status: r.status, j: j, S: S, rpc: rpcCalls };
}
var COS = ['ktc', 'nextrade', 'rtm'];
var SAMPLE = { ktc: { id: L.k1, from: 'office', to: 'travel' }, nextrade: { id: L.n1, from: null, to: 'freight' }, rtm: { id: L.r1, from: null, to: 'rent' } };
function setBody(co) { return { action: 'set_category', company: co, id: SAMPLE[co].id, category_key: SAMPLE[co].to, expected_category: SAMPLE[co].from }; }
function linesBody(co) { return { action: 'bank_lines', company: co, from: '2020-01-01', to: '2026-12-31' }; }

(async function () {
  try {
    console.log('1. the switches');
    // CHANGED ON PURPOSE (Accounting portal, Max 11-12 Dec 2026): five more areas per company — Sales, Purchases, Write journal entries,
    // Month-end and audit trail, Documents — so 27 switches (9 areas x 3 companies); every earlier switch is still there.
    check('27 accountant switches across three companies, including scoped statement review and the portal areas', AA.ACCOUNTANT_PERMS.length === 27 && ['sales', 'purchases', 'journal', 'close', 'documents'].every(function (a) { return COS.every(function (c) { return AA.ACCOUNTANT_PERMS.indexOf('accountant.' + a + '.' + c) >= 0; }); }) && AA.ACCOUNTANT_PERMS.indexOf('accountant.bank.ktc') >= 0 && AA.ACCOUNTANT_PERMS.indexOf('accountant.categories_edit.rtm') >= 0 && ['ktc','nextrade','rtm'].every(function(c){ return AA.ACCOUNTANT_PERMS.includes('accountant.statements.' + c); }), AA.ACCOUNTANT_PERMS);
    check('reports per company = the Tax pack company switches', AA.accountantPerm('reports', 'nextrade') === 'tax_pack.company.nextrade' && AA.accountantPerm('bank', 'egypt') === null);
    check('all of them are sensitive (super admin only) and no role grants them (admin / owner / accounting manager)', AA.ACCOUNTANT_PERMS.every(function (p) { return SP.isSensitivePerm(p) && ['admin', 'owner', 'accounting_manager', 'accountant'].every(function (r) { return !SP.userHasPermission({ role: r, mp: {}, deny: {} }, p); }); }));
    check('the accountant role counts its accountant switches, still nothing else', SP.userHasPermission({ role: 'accountant', mp: { 'accountant.bank.ktc': true }, deny: {} }, 'accountant.bank.ktc') && !SP.userHasPermission({ role: 'accountant', mp: { 'bank_transactions.view': true, 'nextrade.view': true }, deny: {} }, 'bank_transactions.view'));
    check('fence: accountant access is limited to the exact tax, accountant, archive, scoped original-statement and statements-portal routes', fence.ACCOUNTANT_ALLOWED_API.join() === '/api/accounting/tax-pack,/api/accounting/accountant,/api/accounting/ktc-wave-archive,/api/accounting/monthly-statement-original,/api/accounting/statements');
    var sc = AA.accountantScope(false, function (p) { return p === 'accountant.categories_edit.rtm'; }, false);
    check('"Change categories" alone (no Bank transactions) opens nothing to change', sc.rtm.categories_edit === false && sc.rtm.bank === false);

    console.log('2. switch × company — every area, every company, through the real route');
    var areas = ['bank', 'categories', 'categories_edit'];
    for (var ai = 0; ai < areas.length; ai++) {
      for (var ci = 0; ci < COS.length; ci++) {
        var area = areas[ai]; var on = COS[ci];
        var grants = [AA.accountantPerm(area, on)]; if (area === 'categories_edit') { grants.push(AA.accountantPerm('bank', on)); }
        var wrong = [];
        for (var k = 0; k < COS.length; k++) {
          var co = COS[k];
          var b = await call(TOKEN_A, linesBody(co), grants);
          var wantB = co === on && (area === 'bank' || area === 'categories_edit');
          if ((b.status === 200) !== wantB || (!wantB && b.status !== 403)) { wrong.push('bank_lines ' + co + ' ' + b.status); }
          var c = await call(TOKEN_A, { action: 'categories', company: co }, grants);
          var wantC = co === on && (area === 'categories' || area === 'categories_edit');
          if ((c.status === 200) !== wantC || (!wantC && c.status !== 403)) { wrong.push('categories ' + co + ' ' + c.status); }
          var s = await call(TOKEN_A, setBody(co), grants);
          var wantS = co === on && area === 'categories_edit';
          if ((s.status === 200) !== wantS || (!wantS && s.status !== 403)) { wrong.push('set_category ' + co + ' ' + s.status + ' ' + s.j.error); }
          if (!wantS && s.S.hub_audit_log.length) { wrong.push('refused change still wrote ' + co); }
        }
        check(area + ' switched on for ' + on + ' only → that area for ' + on + ' only, everything else 403', wrong.length === 0, wrong);
      }
    }
    var none = await call(TOKEN_A, { action: 'scope' }, ['pnl.view', 'bank_transactions.view', 'nextrade.view', 'categories.apply', 'nextrade.manage']);
    check('an accountant with ordinary Hub switches but no accountant switch: scope all off', none.status === 200 && COS.every(function (c) { var x = none.j.companies[c]; return !x.bank && !x.categories && !x.categories_edit && !x.reports; }), none.j);
    var noneB = await call(TOKEN_A, linesBody('ktc'), ['pnl.view', 'bank_transactions.view']);
    check('… and bank lines are refused for them', noneB.status === 403, noneB.status);
    var rep = await call(TOKEN_A, { action: 'scope' }, ['tax_pack.view', 'tax_pack.company.rtm']);
    check('scope: Reports per company = Tax pack view + the company switch', rep.j.companies.rtm.reports === true && rep.j.companies.ktc.reports === false, rep.j.companies);
    var rep2 = await call(TOKEN_A, { action: 'scope' }, ['tax_pack.company.rtm']);
    check('scope: a company switch without "Can open the reports" opens no reports', rep2.j.companies.rtm.reports === false);
    var bad = await call(TOKEN_A, { action: 'bank_lines', company: 'egypt', from: '2026-01-01', to: '2026-12-31' }, AA.ACCOUNTANT_PERMS);
    check('a company that is not KTC / Nextrade / RTM is refused', bad.status === 400, bad);

    console.log('3. bank lines — what is shown');
    var kb = await call(TOKEN_A, linesBody('ktc'), ['accountant.bank.ktc']);
    var ids = (kb.j.lines || []).map(function (l) { return l.id; });
    check('KTC lines only: never Egypt, Nextrade or RTM', kb.status === 200 && ids.indexOf(L.e1) < 0 && ids.indexOf(L.n1) < 0 && ids.indexOf(L.r1) < 0 && ids.indexOf(L.k1) >= 0, ids);
    check('private account left out (counted)', ids.indexOf(L.k2) < 0 && kb.j.private_left_out === 1, kb.j.private_left_out);
    // CHANGED ON PURPOSE (Max 11 Dec 2026: "Payroll for accountant's always and super admin."): the accountant role always sees payroll;
    // staff (any other role) still need "Tax pack: payroll".
    check('the accountant sees the payroll line without the payroll switch (accountants always)', ids.indexOf(L.k3) >= 0 && kb.j.payroll_left_out === 0, kb.j.payroll_left_out);
    var kbs = await call(TOKEN_A, linesBody('ktc'), ['accountant.bank.ktc'], 'admin'); var kbsIds = (kbs.j.lines || []).map(function (l) { return l.id; });
    check('staff (not an accountant): payroll line left out without "Tax pack: payroll" (counted)', kbs.status === 200 && kbsIds.indexOf(L.k3) < 0 && kbs.j.payroll_left_out >= 1, kbs.j);
    check('duplicates never shown', ids.indexOf(L.kd) < 0);
    check('the visibility window applies: start moved to 2022-03-01, the 2021 line is not there', kb.j.from === '2022-03-01' && kb.j.window_from === '2022-03-01' && ids.indexOf(L.k0) < 0, [kb.j.from, kb.j.window_from]);
    var k1 = (kb.j.lines || []).filter(function (l) { return l.id === L.k1; })[0] || {};
    check('a line carries its category name and account label', k1.category === 'Office' && k1.account === 'Chase ••3774' && k1.amount === 120, k1);
    var kbp = await call(TOKEN_A, linesBody('ktc'), ['accountant.bank.ktc', 'tax_pack.payroll']);
    check('with "Tax pack: payroll" the payroll line is shown', kbp.j.lines.some(function (l) { return l.id === L.k3; }) && kbp.j.payroll_left_out === 0);
    var nba = await call(TOKEN_A, linesBody('nextrade'), ['accountant.bank.nextrade']);
    check('Nextrade: the accountant sees the payroll-category line', nba.status === 200 && nba.j.lines.some(function (l) { return l.id === L.n2; }), nba.j);
    var nb = await call(TOKEN_A, linesBody('nextrade'), ['accountant.bank.nextrade'], 'admin');
    check('Nextrade: staff without the payroll switch — the payroll-category line is left out', nb.status === 200 && !nb.j.lines.some(function (l) { return l.id === L.n2; }) && nb.j.lines.some(function (l) { return l.id === L.n1; }), nb.j);
    var sa = await call(TOKEN_S, linesBody('ktc'), []);
    var saIds = (sa.j.lines || []).map(function (l) { return l.id; });
    check('the super admin: every company open, no window, private + payroll shown, still never Egypt', sa.status === 200 && saIds.indexOf(L.k0) >= 0 && saIds.indexOf(L.k2) >= 0 && saIds.indexOf(L.k3) >= 0 && saIds.indexOf(L.e1) < 0 && sa.j.window_from === null, saIds);
    var before = await call(TOKEN_A, { action: 'bank_lines', company: 'ktc', from: '2020-01-01', to: '2021-12-31' }, ['accountant.bank.ktc']);
    check('a period wholly before the window shows nothing (and says why)', before.status === 200 && before.j.count === 0 && /before the history/.test(before.j.note || ''), before.j);
    var badDate = await call(TOKEN_A, { action: 'bank_lines', company: 'ktc', from: '2026-02-30', to: '2026-03-01' }, ['accountant.bank.ktc']);
    check('a date that is not real is refused', badDate.status === 400);

    console.log('4. changing a category — one line only');
    var EDIT_K = ['accountant.bank.ktc', 'accountant.categories_edit.ktc'];
    var ok1 = await call(TOKEN_A, setBody('ktc'), EDIT_K);
    var row = ok1.S.bank_transactions.filter(function (l) { return l.id === L.k1; })[0];
    check('KTC: the line gets the new classification, saved as a person’s pick', ok1.status === 200 && row.classification === 'travel' && row.category_source === 'classification' && row.updated_by === PROF, [ok1.j, row]);
    check('KTC: no other line changed (no look-alike apply)', ok1.S.bank_transactions.filter(function (l) { return l.id !== L.k1; }).every(function (l, i) { var f = fixture().bank_transactions.filter(function (x) { return x.id === l.id; })[0]; return JSON.stringify(f) === JSON.stringify(l); }));
    check('KTC: no rule learned, no Wave account set; one audit row "bank_classify" with the before value', !(ok1.S.us_expense_rules || []).length && !row.wave_account_id && ok1.S.hub_audit_log.filter(function (a) { return a.action === 'bank_classify'; }).length === 1 && ok1.S.hub_audit_log[0].action === 'bank_classify' && ok1.S.hub_audit_log[0].details.before_classification === 'office' && ok1.S.hub_audit_log[0].details.via === 'accountant', ok1.S.hub_audit_log);
    // v55.83-AHI (changed on purpose — Max 13 Dec, plan A: every change is audited with who, when, before, after and which screen): + the line's history row and the change's row (its Undo)
    check('AHI: + one history row for the line (before office → after travel, screen Tax portal → Transactions) and one row for the whole change', ok1.S.hub_audit_log.length === 3 && ok1.S.hub_audit_log[1].action === 'category_change' && ok1.S.hub_audit_log[1].details.before === 'office' && ok1.S.hub_audit_log[1].details.after === 'travel' && ok1.S.hub_audit_log[1].details.screen === 'portal_transactions' && ok1.S.hub_audit_log[2].action === 'category_change_set' && ok1.S.hub_audit_log[2].entity_id === ok1.S.hub_audit_log[1].details.change_id, ok1.S.hub_audit_log);
    var nx = await call(TOKEN_A, setBody('nextrade'), ['accountant.bank.nextrade', 'accountant.categories_edit.nextrade']);
    var cz = nx.rpc.filter(function (x) { return /^hub_company_categorize/.test(x.name); });
    check('Nextrade: saved through the company books’ categorize step (line, category, the accountant as actor)', nx.status === 200 && cz.length >= 1 && cz[cz.length - 1].args.p.line_id === L.n1 && cz[cz.length - 1].args.p.category_key === 'freight' && cz[cz.length - 1].args.p.actor === PROF, [nx.j, cz]);
    check('Nextrade: the categorize step never allows payroll for the accountant', cz.every(function (x) { return !x.args.p.allow_payroll; }));
    var rt = await call(TOKEN_A, setBody('rtm'), ['accountant.bank.rtm', 'accountant.categories_edit.rtm']);
    check('RTM: saved through the same step', rt.status === 200 && rt.rpc.some(function (x) { return x.name === 'hub_company_categorize' && x.args.p.line_id === L.r1 && x.args.p.category_key === 'rent'; }), rt.j);
    var cross = await call(TOKEN_A, { action: 'set_category', company: 'ktc', id: L.n1, category_key: 'office', expected_category: null }, EDIT_K.concat(['accountant.bank.nextrade']));
    check('a Nextrade line sent as "KTC" → not found, nothing changed', cross.status === 404 && !cross.S.hub_audit_log.length && cross.S.bank_transactions.filter(function (l) { return l.id === L.n1; })[0].classification === null, cross);
    var egy = await call(TOKEN_A, { action: 'set_category', company: 'ktc', id: L.e1, category_key: 'office', expected_category: null }, EDIT_K);
    check('an Egypt line → not found, nothing changed', egy.status === 404 && !egy.S.hub_audit_log.length);
    var stale = await call(TOKEN_A, { action: 'set_category', company: 'ktc', id: L.k1, category_key: 'travel', expected_category: null }, EDIT_K);
    check('a screen that showed an old category → 409, nothing changed', stale.status === 409 && stale.S.bank_transactions.filter(function (l) { return l.id === L.k1; })[0].classification === 'office');
    var noExp = await call(TOKEN_A, { action: 'set_category', company: 'ktc', id: L.k1, category_key: 'travel' }, EDIT_K);
    check('no "category the screen showed" → refused', noExp.status === 400);
    var pend = await call(TOKEN_A, { action: 'set_category', company: 'ktc', id: L.kp, category_key: 'office', expected_category: null }, EDIT_K);
    check('a pending line → 409', pend.status === 409);
    var tr = await call(TOKEN_A, { action: 'set_category', company: 'ktc', id: L.kt, category_key: 'office', expected_category: null }, EDIT_K);
    check('a transfer pair → 409', tr.status === 409);
    var dup = await call(TOKEN_A, { action: 'set_category', company: 'ktc', id: L.kd, category_key: 'office', expected_category: null }, EDIT_K);
    check('a duplicate → 409', dup.status === 409);
    var pr = await call(TOKEN_A, { action: 'set_category', company: 'ktc', id: L.k2, category_key: 'office', expected_category: null }, EDIT_K);
    check('a private-account line → not found', pr.status === 404);
    var pay1 = await call(TOKEN_A, { action: 'set_category', company: 'ktc', id: L.k3, category_key: 'office', expected_category: null }, EDIT_K.concat(['tax_pack.payroll']));
    check('a payroll line (even with "Tax pack: payroll") → super admin only', pay1.status === 403 && pay1.S.bank_transactions.filter(function (l) { return l.id === L.k3; })[0].classification === null);
    var pay2 = await call(TOKEN_A, { action: 'set_category', company: 'ktc', id: L.k1, category_key: 'payroll_tax', expected_category: 'office' }, EDIT_K);
    check('moving a line INTO a payroll category → super admin only', pay2.status === 403);
    // v55.83-AHI (Max 13 Dec: "Or I could just select multiple items and give the same category") — Apply to selected: each line checked against what the screen showed
    function expOf(m) { var e = {}; Object.keys(m).forEach(function (k) { e[k] = m[k]; }); return e; }
    var expAll = {}; expAll[L.k1] = 'office'; [L.kp, L.kt, L.kd, L.k2, L.k0, L.n1].forEach(function (k) { expAll[k] = null; });
    var many = await call(TOKEN_A, { action: 'set_category', company: 'ktc', ids: [L.k1, L.kp, L.kt, L.kd, L.k2, L.k0, L.n1], expected: expOf(expAll), category_key: 'travel' }, EDIT_K);
    var whyM = {}; ((many.j && many.j.refused) || []).forEach(function (r) { whyM[r.id] = r.why; });
    check('AHI Apply to selected: the one good line changes; pending / paired / duplicate / private / before the window / another company are each refused and named; one change id for Undo',
      many.status === 200 && many.j.updated === 1 && many.S.bank_transactions.filter(function (l) { return l.id === L.k1; })[0].classification === 'travel' && whyM[L.kp] === 'pending' && whyM[L.kt] === 'paired' &&
      whyM[L.kd] === 'duplicate' && whyM[L.k2] === 'not_found' && whyM[L.k0] === 'window' && whyM[L.n1] === 'not_found' && !!many.j.change_id &&
      many.S.hub_audit_log.filter(function (x) { return x.action === 'category_change' && x.details.screen === 'portal_transactions'; }).length === 1, many.j);
    var expStale = {}; expStale[L.k1] = null;
    var manyStale = await call(TOKEN_A, { action: 'set_category', company: 'ktc', ids: [L.k1], expected: expStale, category_key: 'travel' }, EDIT_K);
    check('AHI Apply to selected: a line whose category changed since the screen read it is refused "changed" and left as it is', manyStale.status === 200 && manyStale.j.updated === 0 && ((manyStale.j.refused || [])[0] || {}).why === 'changed' && manyStale.S.bank_transactions.filter(function (l) { return l.id === L.k1; })[0].classification === 'office', manyStale.j);
    var manyNoExp = await call(TOKEN_A, { action: 'set_category', company: 'ktc', ids: [L.k1], category_key: 'travel' }, EDIT_K);
    check('AHI Apply to selected without what the screen showed → refused, nothing changed', manyNoExp.status === 400 && manyNoExp.S.bank_transactions.filter(function (l) { return l.id === L.k1; })[0].classification === 'office', manyNoExp.j);
    var manyRo = await call(TOKEN_A, { action: 'set_category', company: 'ktc', ids: [L.k1], expected: expOf(expAll), category_key: 'travel' }, ['accountant.bank.ktc']);
    check('AHI Apply to selected without "Change categories" → refused', manyRo.status === 403, manyRo.j);
    var pay3 = await call(TOKEN_A, { action: 'set_category', company: 'nextrade', id: L.n1, category_key: 'staff', expected_category: null }, ['accountant.bank.nextrade', 'accountant.categories_edit.nextrade']);
    check('Nextrade: into the payroll category → refused, the categorize step never called', pay3.status === 403 && !pay3.rpc.some(function (x) { return /^hub_company_categorize/.test(x.name); }));
    var inact = await call(TOKEN_A, { action: 'set_category', company: 'rtm', id: L.r1, category_key: 'old', expected_category: null }, ['accountant.bank.rtm', 'accountant.categories_edit.rtm']);
    check('a switched-off category → refused', inact.status === 400);
    var other = await call(TOKEN_A, { action: 'set_category', company: 'rtm', id: L.r1, category_key: 'freight', expected_category: null }, ['accountant.bank.rtm', 'accountant.categories_edit.rtm']);
    check('another company’s category → refused', other.status === 400);

    // v55.83-AGX (Codex 12 Dec 15:32) — a lost answer is never “Nothing was changed”
    var IEX = require('../src/lib/portal-income-expenses.js');
    FAULT = { update: { commit: false, error: { code: '23505', message: 'duplicate key value' } } };
    var kRef = await call(TOKEN_A, setBody('ktc'), EDIT_K); FAULT = {};
    check('KTC: a KNOWN refusal (23505) → 500 “Nothing was changed”, line untouched, no audit row', kRef.status === 500 && !kRef.j.uncertain && /Nothing was changed\./.test(kRef.j.error) && kRef.S.bank_transactions.filter(function (l) { return l.id === L.k1; })[0].classification === 'office' && !kRef.S.hub_audit_log.length, kRef.j);
    FAULT = { update: { commit: false, error: { code: '08007', message: 'transaction resolution unknown' } } };
    var kLost = await call(TOKEN_A, setBody('ktc'), EDIT_K); FAULT = {};
    check('KTC: a lost answer (08007) and the line still shows the old category → 502 “not confirmed”, never “Nothing was changed”; audit says unconfirmed', kLost.status === 502 && kLost.j.uncertain === true && kLost.j.error === IEX.IE_SET_UNKNOWN && !/Nothing was changed/.test(kLost.j.error) && kLost.S.hub_audit_log.length === 1 && kLost.S.hub_audit_log[0].action === 'bank_classify_unconfirmed', kLost.j);
    FAULT = { update: { commit: true, error: { message: 'TypeError: fetch failed' } } };
    var kSaved = await call(TOKEN_A, setBody('ktc'), EDIT_K); FAULT = {};
    check('KTC: a lost answer (no code) after the save went in → read back, it is saved: 200 + the normal audit row', kSaved.status === 200 && kSaved.j.category_key === 'travel' && kSaved.S.bank_transactions.filter(function (l) { return l.id === L.k1; })[0].classification === 'travel' && kSaved.S.hub_audit_log.filter(function (a) { return a.action === 'bank_classify'; }).length === 1 && kSaved.S.hub_audit_log[0].action === 'bank_classify' && kSaved.S.hub_audit_log[0].details.confirmed_by_reading_back === true && kSaved.S.hub_audit_log.filter(function (a) { return a.action === 'category_change'; }).length === 1, kSaved.j); // v55.83-AHI: + the line's history row
    var NX = ['accountant.bank.nextrade', 'accountant.categories_edit.nextrade'];
    FAULT = { categorize: { commit: true, error: { code: '40003', message: 'statement completion unknown' } } };
    var nLost = await call(TOKEN_A, setBody('nextrade'), NX); FAULT = {};
    check('Nextrade: a lost answer from the categorize step (40003) → 502 “not confirmed”; audit says unconfirmed', nLost.status === 502 && nLost.j.uncertain === true && nLost.j.error === IEX.IE_SET_UNKNOWN && nLost.S.hub_audit_log.some(function (a) { return a.action === 'company_category_set_unconfirmed'; }), nLost.j);
    FAULT = { categorize: { commit: false, error: { code: 'P0001', message: 'HUB_GUARD: This line is paired as a transfer.' } } };
    var nGuard = await call(TOKEN_A, setBody('nextrade'), NX); FAULT = {};
    check('Nextrade: the step’s own refusal (P0001 HUB_GUARD) → 409 “Nothing was changed”', nGuard.status === 409 && !nGuard.j.uncertain && /Nothing was changed\./.test(nGuard.j.error), nGuard.j);
    FAULT = { categorize: { commit: false, error: { code: '42501', message: 'permission denied' } } };
    var nRef = await call(TOKEN_A, setBody('nextrade'), NX); FAULT = {};
    check('Nextrade: a KNOWN database refusal (42501) → 409 “Nothing was changed”', nRef.status === 409 && !nRef.j.uncertain && /Nothing was changed\./.test(nRef.j.error), nRef.j);
    var ptx = read('src/components/accounting-portal/PortalTransactions.jsx');
    check('Bank transactions screen: a lost answer says “Not confirmed” and reads the line again (never the plain error)', /\} else if \(j && j\.uncertain\) \{\s*\/\/[^\n]*\n\s*setSaveErr\('Not confirmed\. ' \+ IE_SET_UNKNOWN\);\s*if \(dr === detReq\.current\) \{ loadDetail\(row\.id, true\); \}/.test(ptx));
    check('Income & expenses screen: a bank line’s lost answer uses the category words', /m\.book === 'hub_bank' \? IE_SET_UNKNOWN : IE_MOVE_UNKNOWN/.test(read('src/components/accounting-portal/PortalIncomeExpenses.jsx')));
    var editNoBank = await call(TOKEN_A, setBody('ktc'), ['accountant.categories_edit.ktc', 'accountant.categories.ktc']);
    check('"Change categories" without "Bank transactions" → 403', editNoBank.status === 403);

    console.log('5. screens, Settings and the report window switch');
    var src = read('src/app/api/accounting/accountant/route.js');
    // CHANGED ON PURPOSE (v55.83-AHK, Max 13 Dec 2026 — one rules system): a pick in the Tax portal teaches a rule ONLY for a person who may
    // change that company's rules (mayTeach); an accountant's pick still changes that line only (the KTC check above still holds).
    check('route: no rule tables, look-alike apply or Wave account link; rule learning only through learnFromPick behind mayTeach', !/learnRule|applyLookAlikes|waveAccountForCategory|us_expense_rules|company_rules|wave_account_id/.test(src) && (src.match(/learnFromPick\(/g) || []).length === 3 && (src.match(/mayTeach\(who, [a-z']+\) \? await learnFromPick\(/g) || []).length === 3);
    check('route: SWC-safe (no arrow functions, no template strings, no const/let)', !/=>|`|\bconst\b|\blet\b/.test(src.replace(/\/\/[^\n]*/g, '').replace(/export const (dynamic|maxDuration)/g, '')));
    check('route: the KTC update is guarded by the category the line had (a change made a moment ago is never overwritten) and runs once', /var upd = db\.from\('bank_transactions'\)\.update\(/.test(src) && /upd = before === null \? upd\.is\('classification', null\) : upd\.eq\('classification', before\)/.test(src));
    check('route exports only route fields', (src.match(/^export /gm) || []).length === 3 && /export async function POST/.test(src));
    check('report window switch point exists and is OFF (Tax pack reports unchanged)', AA.REPORTS_USE_VISIBILITY_WINDOW === false && /REPORTS_USE_VISIBILITY_WINDOW === true && !who\.superAdmin/.test(read('src/app/api/accounting/tax-pack/route.js')));
    var st = read('src/components/SettingsTab.jsx');
    check('Settings: a grid of Bank transactions / Categories / Change categories × KTC / Nextrade / RTM on the Accountant row', /ACCOUNTANT_GRID_ROWS\.map/.test(st) && /accountantPerm\(row\.area, c\[0\]\)/.test(st) && /togglePermission\(u\.id, key, has\)/.test(st) && /'bank'[\s\S]{0,200}'categories'[\s\S]{0,300}'categories_edit'/.test(st));
    check('Settings: the 9 switches marked super admin only, company report boxes say "Reports"', /ACCOUNTANT_PERMS\.forEach\(p => \{ SENSITIVE_PERMS_UI\[p\] = true; \}\)/.test(st) && /label: 'Reports: KTC'/.test(st));
    // CHANGED ON PURPOSE (accounting portal shell, 12 Dec 2026): /tax-pack is now a thin page that mounts the portal in
    // src/components/accounting-portal/, so "the page" here is the page plus the portal shell files (__tests__/helpers/accounting-portal-source.js).
    // The tabs became left-menu items (Banking → Bank transactions / Categories); each still shows only when a company is switched on.
    var page = require('./helpers/accounting-portal-source').portalSource(ROOT);
    check('/tax-pack: menu items Bank transactions / Categories, each only when a company is switched on', /\['bank', 'Bank transactions'[,\]]/.test(page) && /if \(key === 'bank' \|\| key === 'categories'\) \{ return companiesFor\(c\.acct, key\)\.length > 0; \}/.test(page) && /<AccountantBank companies=\{companiesFor\(acct, 'bank'\)\}/.test(page) && /<AccountantCategories companies=\{companiesFor\(acct, 'categories'\)\}/.test(page));
    var panels = read('src/components/AccountantPanels.jsx');
    check('screen: changes send the category the screen showed (expected_category) and say "only this line"', /expected_category: line\.category_key/.test(panels) && /Only this line changed/.test(panels));
  } catch (e) {
    fail++; console.log('  ✗ test crashed: ' + (e && e.stack || e));
  }
  try { fs.unlinkSync(stubPath); } catch (e) {}
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();

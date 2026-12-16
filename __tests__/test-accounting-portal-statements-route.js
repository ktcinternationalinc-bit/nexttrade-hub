// Accounting portal Build 1 — the REAL route /api/accounting/statements (sign-in service, database and private file store are
// in-memory stand-ins; no network, no live data; every name, number and amount is made up).
// PROVES:
//   1. sign-in: none → 401, cross-site → 403; the person comes from the verified token only (a user id in the body is ignored);
//   2. who may do what, per company: super admin all; an accountant switched on for a company's statements views, uploads, ticks,
//      reconciles, opens the PDF and sees payroll there only; a Tax pack Reports person views only (payroll hidden, PDF refused);
//      Tax pack payroll opens the PDF; nobody else sees anything; Egypt is never asked for; private accounts need the private switch;
//   3. payroll lines are "Payroll (hidden)" with no amount for people without the payroll right, while the server's totals and
//      difference still include them; long numbers in descriptions keep only their last 4 digits;
//   4. upload: a signed, short-lived ticket tied to the person, file, account and period; the server reads the file back, checks
//      it is a PDF, works out size + SHA-256 itself; a changed file / another person's ticket is refused and nothing is recorded;
//   5. open: refused without the payroll right; the open is written down BEFORE any byte is sent; parts come through the route with
//      Cache-Control no-store; every part is checked again; another person's open ticket is refused;
//   6. reopen: the super admin always, the accountant only when the statement shows Recheck; void and manual accounts: super admin;
//   7. before the SQL is run: "Database step not installed yet" and nothing written; the route never deletes anything.
var fs = require('fs');
var path = require('path');
var crypto = require('crypto');
var Module = require('module');
require('../node_modules/sucrase/register');

var ROOT = path.join(__dirname, '..');
var pass = 0, failN = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { failN++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 900) : '')); } }
function read(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }

var KTC = 'QnVzaW5lc3M6NWRkNzI3MDctOTExNC00NjQwLTg4MGQtMjYzNmI3YzM4YTdk', NT = 'NEXTRADE_BOOKS', RTM = 'RTM_BOOKS';
function U(n) { return '30000000-0000-4000-8000-' + ('000000000000' + n).slice(-12); }
var P = { super: U(1), acct: U(2), viewer: U(3), payview: U(4), nobody: U(5), priv: U(6) };
var A = { super: U(11), acct: U(12), viewer: U(13), payview: U(14), nobody: U(15), priv: U(16) };
var TOK = {}; var AUTH_OF = {}; var PROFILE_OF = {};
Object.keys(P).forEach(function (k) { TOK[k] = 'eyJhbGciOiJIUzI1NiJ9.' + k + '.sig'; AUTH_OF[TOK[k]] = A[k]; PROFILE_OF[A[k]] = P[k]; });
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-test-key';
process.env.HUB_SUPER_ADMIN_AUTH_USER_IDS = A.super;

var S, OBJECTS, CALLS, STATE;
function reset() {
  S = {
    users: [{ id: P.super, role: 'super_admin', name: 'Owner' }, { id: P.acct, role: 'accountant', name: 'Outside Accountant' }, { id: P.viewer, role: 'staff', name: 'Report Reader' },
      { id: P.payview, role: 'staff', name: 'Payroll Reader' }, { id: P.nobody, role: 'staff', name: 'Nobody' }, { id: P.priv, role: 'staff', name: 'Private Reader' }],
    module_permissions: [].concat(
      [{ user_id: P.acct, module_name: 'accountant.statements.ktc', has_access: true }],
      ['tax_pack.view', 'tax_pack.company.ktc', 'tax_pack.company.nextrade'].map(function (m) { return { user_id: P.viewer, module_name: m, has_access: true }; }),
      ['tax_pack.view', 'tax_pack.company.ktc', 'tax_pack.payroll'].map(function (m) { return { user_id: P.payview, module_name: m, has_access: true }; }),
      ['tax_pack.view', 'tax_pack.company.ktc', 'bank.view_private'].map(function (m) { return { user_id: P.priv, module_name: m, has_access: true }; })),
    financial_visibility_permissions: [], app_settings: [], company_categories: [{ key: 'staff_pay', is_payroll: true }], expense_categories: [],
    acct_stmt_statements: [
      { id: U(101), company_id: KTC, account_key: 'bank:0101:firsttestbank', period_from: '2025-01-01', period_to: '2025-01-31', status: 'open', revision: 4 },
      { id: U(102), company_id: NT, account_key: 'bank:0202:secondtestbank', period_from: '2025-01-01', period_to: '2025-01-31', status: 'open', revision: 1 },
      { id: U(103), company_id: KTC, account_key: 'bank:0303:firsttestbank', period_from: '2025-01-01', period_to: '2025-01-31', status: 'open', revision: 1 },
      { id: U(104), company_id: KTC, account_key: 'bank:0101:firsttestbank', period_from: '2024-12-01', period_to: '2024-12-31', status: 'reconciled', revision: 7 },
    ],
    acct_stmt_files: [],
  };
  OBJECTS = {}; CALLS = { rpc: [], deletes: 0, opens: [], uploadPlaces: [], downloads: 0 };
  STATE = { missing: false, effective: { }, readError: false };
  STATE.effective[U(101)] = 'open'; STATE.effective[U(104)] = 'reconciled';
}
var ACCOUNTS = [
  { company_id: KTC, account_key: 'bank:0101:firsttestbank', kind: 'bank', last_four: '0101', bank_name: 'First Test Bank', currency: 'USD', is_private: false, payroll_account: false, source: 'feed', feed_ids: ['f1'] },
  { company_id: KTC, account_key: 'bank:0303:firsttestbank', kind: 'bank', last_four: '0303', bank_name: 'First Test Bank', currency: 'USD', is_private: true, payroll_account: false, source: 'feed', feed_ids: ['f3'] },
  { company_id: KTC, account_key: 'card:0404:cardtestbank', kind: 'card', last_four: '0404', bank_name: 'Card Test Bank', currency: 'USD', is_private: false, payroll_account: false, source: 'feed', feed_ids: ['f4'] },
  { company_id: NT, account_key: 'bank:0202:secondtestbank', kind: 'bank', last_four: '0202', bank_name: 'Second Test Bank 987654321', currency: 'USD', is_private: false, payroll_account: false, source: 'feed', feed_ids: ['f2'] },
];
function visibleAccounts(companies, priv) { return ACCOUNTS.filter(function (a) { return companies.indexOf(a.company_id) >= 0 && (priv || !a.is_private); }); }
function detailOf(id, priv, floor) {
  var s = S.acct_stmt_statements.filter(function (x) { return x.id === id; })[0]; if (!s) { return null; }
  if (floor && s.period_from < floor) { return null; }
  var acc = visibleAccounts([s.company_id], priv).filter(function (a) { return a.account_key === s.account_key; })[0]; if (!acc) { return null; }
  return {
    statement: { id: s.id, company_id: s.company_id, account_key: s.account_key, period_from: s.period_from, period_to: s.period_to, status: s.status, effective: STATE.effective[s.id] || 'open',
      opening_minor: null, opening_by: null, closing_minor: 52000, closing_source: 'read', closing_by_name: 'Outside Accountant', revision: s.revision, changed_lines: 0 },
    account: acc, prior: { id: U(104), period_from: '2024-12-01', period_to: '2024-12-31', closing_minor: 10000, status: 'reconciled', effective: 'reconciled' },
    window: { from: '2024-11-28', to: '2025-02-03' },
    files: [{ id: U(201), bytes: 2048, sha256: 'a'.repeat(64), uploaded_at: '2025-02-02T10:00:00Z', uploaded_by_name: 'Outside Accountant' }],
    line_count: 5,
    lines: [
      { id: U(301), date: '2025-01-03', amount: 100000, pending: false, duplicate: false, name: 'Customer deposit ref 123456789012', merchant_name: null, cleared: 'auto', cleared_amount: 100000, cleared_date: '2025-01-03' },
      { id: U(302), date: '2025-01-15', amount: -58000, pending: false, duplicate: false, name: 'ADP PAYROLL 5550001111', merchant_name: 'ADP', cleared: 'manual', cleared_amount: -58000, cleared_date: '2025-01-15' },
      { id: U(303), date: '2025-01-20', amount: -2500, pending: false, duplicate: false, name: 'Wire out', company_category: 'staff_pay', cleared: null },
      { id: U(304), date: '2025-01-21', amount: -700, pending: true, duplicate: false, name: 'Pending card', cleared: null },
      { id: U(305), date: '2025-01-22', amount: -4000, pending: false, duplicate: true, name: 'Supplier payment', cleared: null },
    ],
    missing_lines: [],
    events: [{ id: 9, action: 'tick', at: '2025-02-02T10:05:00Z', actor_name: 'Outside Accountant', before: { cleared_count: 0, cleared_sum_minor: 0 }, after: { added: [U(301), U(302)], removed: [], source: 'auto', cleared_count: 2, cleared_sum_minor: 42000 } }],
  };
}
var RPC = {
  bank_visibility_profile_for_identity: function (a) { var p = PROFILE_OF[a.p_auth_user_id]; return { data: p ? [{ profile_id: p }] : [] }; },
  acct_stmt_grid: function (a) {
    return { data: { accounts: visibleAccounts(a.p_companies, a.p_private), statements: S.acct_stmt_statements.filter(function (s) { return a.p_companies.indexOf(s.company_id) >= 0 && s.period_to >= a.p_from && (!a.p_floor || s.period_from >= a.p_floor); })
      .map(function (s) { return { id: s.id, company_id: s.company_id, account_key: s.account_key, period_from: s.period_from, period_to: s.period_to, effective: STATE.effective[s.id] || 'open', files: 1, has_closing: true }; }),
      archive: a.p_companies.indexOf(KTC) >= 0 ? [{ account_mask: '0101', month: '2025-03-01', status: 'reconciled', matched_count: 4, difference_cents: 0 }] : [] } };
  },
  acct_stmt_detail: function (a) { return { data: detailOf(a.p_statement, a.p_private, a.p_floor) }; },
  acct_stmt_account_list: function (a) { return { data: visibleAccounts(a.p_companies, a.p_private) }; },
  acct_stmt_file_add: function (a) { S.acct_stmt_files.push({ id: a.p_file, statement_id: U(101), company_id: a.p_company, account_key: a.p_account_key, sha256: a.p_sha256, period_from: a.p_from, period_to: a.p_to }); return { data: { ok: true, statement_id: U(101), file_id: a.p_file, created: false } }; },
  acct_stmt_file_for_open: function (a) {
    var f = S.acct_stmt_files.filter(function (x) { return x.id === a.p_file; })[0]; if (!f) { return { data: null }; }
    if (!visibleAccounts([f.company_id], a.p_private).some(function (x) { return x.account_key === f.account_key; })) { return { data: null }; }
    return { data: { file_id: f.id, statement_id: f.statement_id, company_id: f.company_id, account_key: f.account_key, storage_path: f.storage_path, bytes: f.bytes, sha256: f.sha256, period_from: f.period_from, period_to: f.period_to } };
  },
  acct_stmt_log_open: function (a) { CALLS.opens.push({ file: a.p_file, actor: a.p_actor, downloadsBefore: CALLS.downloads }); return { data: true }; },
};
['acct_stmt_set_balance', 'acct_stmt_approve_opening', 'acct_stmt_tick', 'acct_stmt_reconcile', 'acct_stmt_reopen', 'acct_stmt_void'].forEach(function (n) { RPC[n] = function (a) { return { data: { ok: true, revision: a.p_revision + 1, added: (a.p_add || []).length, removed: (a.p_remove || []).length } }; }; });
RPC.acct_stmt_add_manual_account = function (a) { return { data: { ok: true, account_key: 'manual:' + a.p_id } }; };

function val(r, c) { return r[c] === undefined ? null : r[c]; }
function builder(table) {
  var st = { filters: [], mode: 'select', limit: null };
  var api = {
    eq: function (c, v) { st.filters.push(function (r) { return val(r, c) === v; }); },
    neq: function (c, v) { st.filters.push(function (r) { return val(r, c) !== v; }); },
    lte: function (c, v) { st.filters.push(function (r) { return val(r, c) <= v; }); },
    gte: function (c, v) { st.filters.push(function (r) { return val(r, c) >= v; }); },
    in: function (c, a) { st.filters.push(function (r) { return (a || []).indexOf(val(r, c)) >= 0; }); },
    limit: function (n) { st.limit = n; },
    update: function () { st.mode = 'write'; }, insert: function () { st.mode = 'write'; }, upsert: function () { st.mode = 'write'; },
    delete: function () { st.mode = 'write'; CALLS.deletes++; },
  };
  function result() {
    if (STATE.missing && /^acct_stmt_/.test(table)) { return { data: null, error: { code: '42P01', message: 'relation does not exist' } }; }
    if (STATE.readError && table === 'module_permissions') { return { data: null, error: { message: 'down' } }; }
    if (st.mode === 'write') { CALLS.writes = (CALLS.writes || 0) + 1; return { data: null, error: { message: 'writes are not allowed in this test' } }; }
    var got = (S[table] || []).filter(function (r) { return st.filters.every(function (f) { return f(r); }); });
    if (st.limit) { got = got.slice(0, st.limit); }
    return { data: got.map(function (r) { return Object.assign({}, r); }), error: null };
  }
  var proxy = new Proxy({}, { get: function (t, k) {
    if (k === 'then') { return function (res, rej) { return Promise.resolve(result()).then(res, rej); }; }
    if (k === 'maybeSingle' || k === 'single') { return function () { var r = result(); return Promise.resolve(r.error ? r : { data: r.data[0] || null, error: null }); }; }
    if (k === 'range') { return function () { return Promise.resolve(result()); }; }
    return function () { if (api[k]) { api[k].apply(null, arguments); } return proxy; };
  } });
  return proxy;
}
var fakeDb = {
  auth: { getUser: function (t) { var id = AUTH_OF[t] || null; return Promise.resolve(id ? { data: { user: { id: id } }, error: null } : { data: { user: null }, error: { message: 'bad' } }); } },
  rpc: function (name, args) {
    CALLS.rpc.push({ name: name, args: args });
    if (STATE.missing && /^acct_stmt_/.test(name)) { return Promise.resolve({ data: null, error: { code: 'PGRST202', message: 'no such function' } }); }
    var f = RPC[name]; var r = f ? f(args || {}) : { data: null, error: { code: 'PGRST202', message: 'no such function' } };
    return Promise.resolve({ data: r.data === undefined ? null : r.data, error: r.error || null });
  },
  from: function (t) { return builder(t); },
  storage: { from: function (bucket) {
    return {
      createSignedUploadUrl: function (p) { CALLS.uploadPlaces.push({ bucket: bucket, path: p }); return Promise.resolve(STATE.missing ? { data: null, error: { message: 'Bucket not found' } } : { data: { signedUrl: 'https://db.test/up', token: 'up-token', path: p }, error: null }); },
      download: function (p) { CALLS.downloads++; var b = OBJECTS[bucket + '|' + p]; return Promise.resolve(b ? { data: new Blob([b]), error: null } : { data: null, error: { message: 'Object not found' } }); },
      remove: function () { CALLS.deletes++; return Promise.resolve({ data: null, error: null }); },
      createSignedUrl: function () { CALLS.signedUrls = (CALLS.signedUrls || 0) + 1; return Promise.resolve({ data: { signedUrl: 'x' }, error: null }); },
    };
  } },
};
var stubPath = path.join(__dirname, '.statements-supabase-stub.js');
fs.writeFileSync(stubPath, 'module.exports = { createClient: function () { return global.__STATEMENTS_FAKE_DB; } };\n');
global.__STATEMENTS_FAKE_DB = fakeDb;
var origResolve = Module._resolveFilename;
Module._resolveFilename = function (request) { if (request === '@supabase/supabase-js') { return stubPath; } return origResolve.apply(this, arguments); };

var route = require('../src/app/api/accounting/statements/route.js');
var SRV = require('../src/lib/statement-portal-server.js');
var RULES = require('../src/lib/statement-portal-rules.js');
var fence = require('../src/lib/accountant-fence.js');

async function raw(who, body, headers) {
  var h = { origin: 'https://hub.test', 'content-type': 'application/json' };
  if (who) { h.authorization = 'Bearer ' + TOK[who]; }
  Object.assign(h, headers || {});
  return route.POST(new Request('https://hub.test/api/accounting/statements', { method: 'POST', body: JSON.stringify(body), headers: h }));
}
async function call(who, body, headers) { var r = await raw(who, body, headers); var j = await r.json(); return { status: r.status, j: j, cache: r.headers.get('cache-control') }; }
function rpcs(name) { return CALLS.rpc.filter(function (c) { return c.name === name; }); }
function pdfBytes(n) { var head = Buffer.from('%PDF-1.4\n% made-up test statement\n'); var b = Buffer.alloc(Math.max(n, head.length), 0x20); head.copy(b); return b; }
function sha(b) { return crypto.createHash('sha256').update(b).digest('hex'); }

(async function () {
  try {
    reset();
    console.log('1. sign-in');
    var r = await call(null, { action: 'grid' });
    check('no sign-in → 401', r.status === 401 && r.j.ok === false);
    r = await call('viewer', { action: 'grid' }, { origin: 'https://evil.test' });
    check('another site → 403', r.status === 403);
    r = await call('nobody', { action: 'grid' });
    check('a person with no statements and no Tax pack company → 403, nothing read', r.status === 403 && rpcs('acct_stmt_grid').length === 0);
    r = await call('nobody', { action: 'scope' });
    check('scope tells the screen: nothing open', r.status === 200 && r.j.companies.length === 0);
    check('every answer is no-store', /no-store/.test(r.cache));

    console.log('1a. archive download list uses the same file permission and private-account scope');
    S.acct_stmt_files = [
      { id: U(201), statement_id: U(101), bytes: 100, storage_path: 'private-location' },
      { id: U(202), statement_id: U(102), bytes: 200, storage_path: 'private-location' },
      { id: U(203), statement_id: U(103), bytes: 300, storage_path: 'private-location' },
    ];
    var archiveRequest = { action: 'download_manifest', accounts: ['ktc|bank:0101:firsttestbank', 'nextrade|bank:0202:secondtestbank', 'ktc|bank:0303:firsttestbank'], from: '2025-01-01', to: '2025-12-31' };
    r = await call('super', archiveRequest);
    check('a super admin can select PDFs from several permitted accounts', r.status === 200 && r.j.files.length === 3);
    check('the list never exposes a private storage address or download ticket', r.j.files.every(function (f) { return !f.storage_path && !f.ticket; }) && !JSON.stringify(r.j).includes('private-location'));
    r = await call('acct', archiveRequest);
    check('accountants see only documents for their permitted company and non-private accounts', r.status === 200 && r.j.files.length === 1 && r.j.files[0].id === U(201));
    r = await call('viewer', archiveRequest);
    check('view-only permissions do not expose any PDF identifier for bulk download', r.status === 200 && r.j.files.length === 0);
    r = await call('super', Object.assign({}, archiveRequest, { from: '2025-02-01' }));
    check('the selected date range excludes earlier PDFs', r.status === 200 && r.j.files.length === 0);
    check('the manifest does not read PDF bytes or skip file-opening audit', CALLS.downloads === 0 && CALLS.opens.length === 0);
    reset();
    console.log('2. the grid: one database call, per-company, no Egypt, private hidden');
    reset();
    r = await call('super', { action: 'grid' });
    var g = rpcs('acct_stmt_grid');
    check('super admin: ONE grid call with KTC, Nextrade and RTM (never Egypt), private on, no window', r.status === 200 && g.length === 1 && g[0].args.p_companies.join() === [KTC, NT, RTM].join() && g[0].args.p_private === true && g[0].args.p_floor === null && g[0].args.p_from === '2025-01-01' && g[0].args.p_to === '2026-12-31');
    check('super admin sees the KTC 2025 archive month', r.j.archive.length === 1 && r.j.archive[0].last_four === '0101' && r.j.archive[0].month === '2025-03');
    check('bank names lose long numbers', r.j.accounts.filter(function (a) { return a.company === 'nextrade'; })[0].bank_name === 'Second Test Bank ••4321');
    reset();
    r = await call('acct', { action: 'grid' });
    g = rpcs('acct_stmt_grid');
    check('accountant switched on for KTC statements: only KTC is asked, private off', g[0].args.p_companies.join() === KTC && g[0].args.p_private === false && r.j.companies.length === 1 && r.j.companies[0].key === 'ktc');
    check('their rights: upload, reconcile, payroll; not manage', r.j.companies[0].rights.upload && r.j.companies[0].rights.reconcile && r.j.companies[0].rights.payroll && !r.j.companies[0].rights.manage);
    check('the private account is not listed for them', !r.j.accounts.some(function (a) { return a.last_four === '0303'; }));
    reset();
    r = await call('viewer', { action: 'grid' });
    check('Tax pack Reports person: KTC + Nextrade, view only', rpcs('acct_stmt_grid')[0].args.p_companies.join() === [KTC, NT].join() && r.j.companies.every(function (c) { return c.rights.view && !c.rights.upload && !c.rights.reconcile && !c.rights.payroll; }));
    reset();
    S.app_settings = [{ key: 'accounting_visibility_window', value: { window: 'custom', customFrom: '2025-06-01' } }];
    r = await call('viewer', { action: 'grid' });
    check('the history window goes to the database for non-super-admins', rpcs('acct_stmt_grid')[0].args.p_floor === '2025-06-01' && r.j.floor === '2025-06-01');
    reset(); STATE.readError = true;
    r = await call('viewer', { action: 'grid' });
    check('permissions unreadable → 503, nothing read', r.status === 503 && rpcs('acct_stmt_grid').length === 0);

    console.log('3. one statement: payroll hidden for view-only people, totals still complete; long numbers masked');
    reset();
    var dv = await call('viewer', { action: 'detail', statement_id: U(101) });
    var pay = dv.j.lines.filter(function (l) { return l.id === U(302); })[0];
    var cat = dv.j.lines.filter(function (l) { return l.id === U(303); })[0];
    check('the payroll line (by its words) shows "Payroll (hidden)" with no amount', dv.status === 200 && pay.payroll_hidden === true && pay.amount === null && pay.cleared_amount === null && pay.text === 'Payroll (hidden)');
    check('a line in a payroll company category is hidden too', cat.payroll_hidden === true && cat.amount === null);
    check('the totals still count it: opening 100.00 + 1,000.00 − 580.00 = 520.00, difference 0.00', dv.j.sum.opening === 10000 && dv.j.sum.cleared_in === 100000 && dv.j.sum.cleared_out === 58000 && dv.j.sum.book === 52000 && dv.j.sum.difference === 0);
    check('outstanding at the end counts the hidden line too (not pending, not duplicate)', dv.j.outstanding.count === 1 && dv.j.outstanding.out === 2500 && dv.j.report.adjusted_book === 49500);
    check('a reference number keeps only its last 4', dv.j.lines[0].text === 'Customer deposit ref ••9012');
    check('no PDF for them; the history does not carry sums', dv.j.can_open_pdf === false && dv.j.events[0].after.added === 2 && dv.j.events[0].after.cleared_sum_minor === undefined);
    check('no 9+ digit number anywhere in the answer', !/\d{9,}/.test(JSON.stringify(dv.j).replace(/"[0-9a-f-]{36}"/g, '""')));
    reset();
    var da = await call('acct', { action: 'detail', statement_id: U(101) });
    check('the accountant of that company sees the payroll amounts (Max: payroll for accountants always)', da.status === 200 && da.j.lines.filter(function (l) { return l.id === U(302); })[0].amount === -58000 && da.j.payroll_hidden_count === 0 && da.j.can_open_pdf === true);
    var dn = await call('acct', { action: 'detail', statement_id: U(102) });
    check('…but not another company’s statement (404, nothing said about it)', dn.status === 404);
    var dp = await call('viewer', { action: 'detail', statement_id: U(103) });
    var dp2 = await call('priv', { action: 'detail', statement_id: U(103) });
    check('a private account’s statement: 404 without the private switch, shown with it', dp.status === 404 && dp2.status === 200);
    S.app_settings = [{ key: 'accounting_visibility_window', value: { window: 'custom', customFrom: '2025-06-01' } }];
    var dw = await call('viewer', { action: 'detail', statement_id: U(101) });
    check('a statement before the history window: 404', dw.status === 404);

    console.log('4. upload: ticket, read-back, size + SHA-256 on the server');
    reset();
    var pdf = pdfBytes(5000); var h = sha(pdf);
    var base = { company: 'ktc', account_key: 'bank:0101:firsttestbank', period_from: '2025-02-01', period_to: '2025-02-28', sha256: h, bytes: pdf.length };
    r = await call('viewer', Object.assign({ action: 'upload_start' }, base));
    check('a view-only person cannot add a statement', r.status === 403 && CALLS.uploadPlaces.length === 0);
    r = await call('acct', Object.assign({ action: 'upload_start' }, base, { company: 'egypt' }));
    check('Egypt (or any other company) is refused', r.status === 403);
    r = await call('acct', Object.assign({ action: 'upload_start' }, base, { account_key: 'bank:0303:firsttestbank' }));
    check('a private account is refused for an accountant without the private switch', r.status === 403 && CALLS.uploadPlaces.length === 0);
    var st = await call('acct', Object.assign({ action: 'upload_start', user_id: P.super }, base));
    check('the accountant gets a private upload place named by the server', st.status === 200 && st.j.bucket === 'bank-statements' && /^ktc\/[0-9a-f-]{36}\.pdf$/.test(st.j.path) && st.j.path === 'ktc/' + st.j.file_id + '.pdf' && CALLS.uploadPlaces[0].path === st.j.path && /^[0-9a-f]{64}$/.test(st.j.ticket));
    var done = Object.assign({ action: 'upload_done', file_id: st.j.file_id, ticket: st.j.ticket, expires_at: st.j.expires_at, closing_minor: 52000, closing_source: 'read' }, base);
    r = await call('acct', done);
    check('nothing arrived yet → refused, nothing recorded', r.status === 409 && rpcs('acct_stmt_file_add').length === 0);
    OBJECTS['bank-statements|' + st.j.path] = pdf;
    r = await call('super', done);
    check('another person cannot finish this upload with the ticket', r.status === 403 && rpcs('acct_stmt_file_add').length === 0);
    r = await call('acct', Object.assign({}, done, { period_to: '2025-03-31' }));
    check('a changed period breaks the ticket', r.status === 403 && rpcs('acct_stmt_file_add').length === 0);
    r = await call('acct', Object.assign({}, done, { sha256: 'b'.repeat(64) }));
    check('a different fingerprint breaks the ticket', r.status === 403);
    OBJECTS['bank-statements|' + st.j.path] = Buffer.concat([pdf.subarray(0, pdf.length - 1), Buffer.from('X')]);
    r = await call('acct', done);
    check('the file that arrived differs from the one chosen → refused', r.status === 409 && rpcs('acct_stmt_file_add').length === 0);
    var notPdf = Buffer.alloc(pdf.length, 0x41); OBJECTS['bank-statements|' + st.j.path] = notPdf;
    var st2 = await call('acct', Object.assign({ action: 'upload_start' }, base, { sha256: sha(notPdf) }));
    OBJECTS['bank-statements|' + st2.j.path] = notPdf;
    r = await call('acct', Object.assign({}, done, { file_id: st2.j.file_id, ticket: st2.j.ticket, expires_at: st2.j.expires_at, sha256: sha(notPdf) }));
    check('a file that is not a PDF → refused', r.status === 400 && rpcs('acct_stmt_file_add').length === 0);
    OBJECTS['bank-statements|' + st.j.path] = pdf;
    r = await call('acct', Object.assign({}, done, { user_id: P.super, p_actor: P.super }));
    var fa = rpcs('acct_stmt_file_add')[0];
    check('the real PDF is recorded once: server path, server SHA-256 and size, the SIGNED-IN person (body ids ignored), private off', r.status === 200 && fa && fa.args.p_path === st.j.path && fa.args.p_sha256 === h && fa.args.p_bytes === pdf.length && fa.args.p_actor === P.acct && fa.args.p_private === false && fa.args.p_company === KTC && fa.args.p_closing === 52000 && fa.args.p_closing_source === 'read');
    S.acct_stmt_files[0].storage_path = st.j.path; S.acct_stmt_files[0].bytes = pdf.length;
    S.acct_stmt_statements.push({ id: U(101), company_id: KTC, account_key: 'bank:0101:firsttestbank', period_from: '2025-01-01', period_to: '2025-01-31', status: 'open', revision: 4 });
    r = await call('acct', Object.assign({ action: 'upload_start' }, base));
    check('the same PDF again is refused before any upload place is made', r.status === 409 && r.j.code === 'duplicate' && CALLS.uploadPlaces.length === 2);
    r = await call('acct', Object.assign({ action: 'upload_start' }, base, { sha256: 'c'.repeat(64), period_from: '2025-01-15', period_to: '2025-02-14' }));
    check('dates that overlap another statement are refused before upload', r.status === 409 && r.j.code === 'overlap');

    console.log('5. opening the PDF: payroll right, logged first, streamed in parts, no-store');
    var fileId = S.acct_stmt_files[0].id;
    r = await call('viewer', { action: 'open_start', file_id: fileId });
    check('a view-only person cannot open the PDF (it shows payroll) and nothing is logged', r.status === 403 && r.j.code === 'payroll' && CALLS.opens.length === 0 && CALLS.downloads === 4);
    var o = await call('payview', { action: 'open_start', file_id: fileId });
    check('Tax pack payroll may open it; the open is written down before any byte is read', o.status === 200 && CALLS.opens.length === 1 && CALLS.opens[0].actor === P.payview && CALLS.opens[0].downloadsBefore === 4 && o.j.parts === 1 && o.j.sha256 === h);
    var part = await raw('payview', { action: 'open_part', file_id: fileId, part: 0, ticket: o.j.ticket, expires_at: o.j.expires_at });
    var got = Buffer.from(await part.arrayBuffer());
    check('the part comes through the route, exact bytes, octet-stream, no-store', part.status === 200 && got.equals(pdf) && /octet-stream/.test(part.headers.get('content-type')) && /no-store/.test(part.headers.get('cache-control')));
    r = await call('acct', { action: 'open_part', file_id: fileId, part: 0, ticket: o.j.ticket, expires_at: o.j.expires_at });
    check('another person cannot use that open ticket', r.status === 403);
    S.module_permissions = S.module_permissions.filter(function (m) { return !(m.user_id === P.payview && m.module_name === 'tax_pack.payroll'); });
    r = await call('payview', { action: 'open_part', file_id: fileId, part: 0, ticket: o.j.ticket, expires_at: o.j.expires_at });
    check('the right is checked again on every part (switched off → refused)', r.status === 403);
    var big = pdfBytes(7 * 1024 * 1024); OBJECTS['bank-statements|ktc/' + U(202) + '.pdf'] = big;
    S.acct_stmt_files.push({ id: U(202), statement_id: U(101), company_id: KTC, account_key: 'bank:0101:firsttestbank', storage_path: 'ktc/' + U(202) + '.pdf', bytes: big.length, sha256: sha(big), period_from: '2025-01-01', period_to: '2025-01-31' });
    var ob = await call('acct', { action: 'open_start', file_id: U(202) });
    var chunks = [];
    for (var i = 0; i < ob.j.parts; i++) { var pr = await raw('acct', { action: 'open_part', file_id: U(202), part: i, ticket: ob.j.ticket, expires_at: ob.j.expires_at }); chunks.push(Buffer.from(await pr.arrayBuffer())); }
    check('a 7 MB statement comes in 3 parts of at most 3 MB that join to the exact file', ob.j.parts === 3 && chunks.every(function (c) { return c.length <= 3 * 1024 * 1024; }) && Buffer.concat(chunks).equals(big));
    r = await call('acct', { action: 'open_part', file_id: U(202), part: 3, ticket: ob.j.ticket, expires_at: ob.j.expires_at });
    check('no part past the end', r.status === 400);

    console.log('6. writes: who may tick, reconcile, reopen, void, add accounts');
    reset();
    r = await call('viewer', { action: 'tick', statement_id: U(101), revision: 4, add: [U(303)] });
    check('a view-only person cannot tick', r.status === 403 && rpcs('acct_stmt_tick').length === 0);
    r = await call('acct', { action: 'tick', statement_id: U(101), revision: 4, add: [U(303)], remove: [U(302)], source: 'auto', user_id: P.super });
    var tk = rpcs('acct_stmt_tick')[0];
    check('the accountant ticks: the signed-in person, private off, the statement’s own revision', r.status === 200 && tk.args.p_actor === P.acct && tk.args.p_private === false && tk.args.p_revision === 4 && tk.args.p_add[0] === U(303) && tk.args.p_remove[0] === U(302) && tk.args.p_source === 'auto');
    r = await call('acct', { action: 'tick', statement_id: U(101), revision: 4, add: ['not-a-line'] });
    check('a bad line id is refused before the database', r.status === 400 && rpcs('acct_stmt_tick').length === 1);
    r = await call('acct', { action: 'tick', statement_id: U(102), revision: 1, add: [U(303)] });
    check('another company’s statement: 404', r.status === 404);
    r = await call('acct', { action: 'reconcile', statement_id: U(101), revision: 5 });
    check('the accountant reconciles', r.status === 200 && rpcs('acct_stmt_reconcile')[0].args.p_actor === P.acct);
    r = await call('acct', { action: 'approve_opening', statement_id: U(101), revision: 5 });
    check('an accountant’s approval is never the super admin’s', rpcs('acct_stmt_approve_opening')[0].args.p_super === false);
    r = await call('super', { action: 'approve_opening', statement_id: U(101), revision: 5 });
    check('the super admin’s approval is marked as such', rpcs('acct_stmt_approve_opening')[1].args.p_super === true);
    r = await call('acct', { action: 'reopen', statement_id: U(104), revision: 7, reason: 'closing typed wrong' });
    check('the accountant cannot reopen a statement that is still Reconciled', r.status === 403 && rpcs('acct_stmt_reopen').length === 0);
    STATE.effective[U(104)] = 'recheck';
    r = await call('acct', { action: 'reopen', statement_id: U(104), revision: 7, reason: 'a ticked line changed' });
    check('…but may reopen one that shows Recheck', r.status === 200 && rpcs('acct_stmt_reopen').length === 1);
    r = await call('acct', { action: 'void', statement_id: U(101), revision: 5, reason: 'wrong account' });
    check('only the super admin voids', r.status === 403 && rpcs('acct_stmt_void').length === 0);
    r = await call('super', { action: 'void', statement_id: U(101), revision: 5, reason: 'wrong account' });
    check('the super admin voids (with a reason)', r.status === 200 && rpcs('acct_stmt_void')[0].args.p_reason === 'wrong account');
    r = await call('acct', { action: 'add_account', company: 'ktc', kind: 'bank', last_four: '0505', bank_name: 'Old Test Bank' });
    check('only the super admin adds an account that is not in the feed', r.status === 403);
    r = await call('super', { action: 'add_account', company: 'rtm', kind: 'card', last_four: '0505', bank_name: 'Card 1234567890' });
    check('a long number in the bank name is refused', r.status === 400 && rpcs('acct_stmt_add_manual_account').length === 0);
    r = await call('super', { action: 'add_account', company: 'rtm', kind: 'card', last_four: '0505', bank_name: 'Old Test Card' });
    check('the super admin adds one (last 4 only)', r.status === 200 && rpcs('acct_stmt_add_manual_account')[0].args.p_company === RTM && rpcs('acct_stmt_add_manual_account')[0].args.p_last_four === '0505');
    r = await call('acct', { action: 'set_closing', statement_id: U(101), revision: 5, minor: 12.5 });
    check('a closing that is not whole cents is refused', r.status === 400);

    console.log('7. before the SQL is run');
    reset(); STATE.missing = true;
    r = await call('super', { action: 'grid' });
    check('grid → "Database step not installed yet", 503', r.status === 503 && /Database step not installed yet/.test(r.j.error) && /accounting-portal-statements\.sql/.test(r.j.error));
    r = await call('acct', Object.assign({ action: 'upload_start' }, base));
    check('upload → not installed, no upload place made', r.status === 503 && /not installed/.test(r.j.error) && CALLS.uploadPlaces.length === 0);
    r = await call('acct', { action: 'tick', statement_id: U(101), revision: 4, add: [U(303)] });
    check('tick → not installed', r.status === 503 && /not installed/.test(r.j.error));
    check('the route never deletes, never writes a table directly, never makes a signed download link', CALLS.deletes === 0 && !CALLS.writes && !CALLS.signedUrls);

    console.log('8. the rules, the fence, the code');
    var none = function () { return false; };
    check('rules: super admin everything', JSON.stringify(RULES.statementRights(true, none, 'rtm')) === JSON.stringify({ view: true, upload: true, reconcile: true, approve: true, payroll: true, manage: true }));
    check('rules: Egypt and unknown companies get nothing, even for the super admin', !RULES.statementRights(true, none, 'egypt').view && RULES.STATEMENT_COMPANIES.join() === 'ktc,nextrade,rtm');
    check('rules: payroll is ONE named rule (super admin, the company’s statements accountant, Tax pack payroll)', RULES.STATEMENT_PAYROLL_RULE.superAdmin === true && RULES.STATEMENT_PAYROLL_RULE.statementsAccountant === true && RULES.STATEMENT_PAYROLL_RULE.taxPackPayroll === true);
    check('rules: Tax pack payroll without a company opens nothing', !RULES.statementRights(false, function (p) { return p === 'tax_pack.payroll' || p === 'tax_pack.view'; }, 'ktc').view);
    check('rules: the history window is one switch, on', RULES.STATEMENTS_USE_VISIBILITY_WINDOW === true);
    check('rules: the old Tax-pack-payroll requirement for viewing is one named switch, off', RULES.STATEMENTS_REQUIRE_TAX_PACK_PAYROLL === false && RULES.statementRights(false, function (p) { return p === 'tax_pack.view' || p === 'tax_pack.company.ktc'; }, 'ktc').view === true);
    check('fence: an accountant sign-in may use this route', fence.accountantMayUse(new Request('https://hub.test/api/accounting/statements')) && !fence.accountantMayUse(new Request('https://hub.test/api/accounting/statements-x')));
    var routeSrc = read('src/app/api/accounting/statements/route.js'); var srv = read('src/lib/statement-portal-server.js'); var rules = read('src/lib/statement-portal-rules.js');
    check('route + server + rules: var and string concatenation, no template literals', [routeSrc, srv, rules, read('src/lib/statement-reconcile.js'), read('src/lib/statement-reader.js'), read('src/lib/statement-report.js')].every(function (s) { return s.indexOf('`') < 0; }) && /var access;/.test(routeSrc));
    check('route: the sign-in check runs first', routeSrc.indexOf('authorizeBankVisibility(req, createClient, process.env)') > 0 && routeSrc.indexOf('authorizeBankVisibility(req') < routeSrc.indexOf('statementsRequest(req, access)'));
    check('server: no delete / remove / public URL anywhere', !/\.remove\(|\.delete\(|getPublicUrl|createSignedUrl\(/.test(srv));
    var ui = read('src/components/BankStatementsPortal.jsx');
    check('screen: calls only this route (hubFetch) and the signed upload place; reads PDFs in the browser', /hubFetch\(ENDPOINT/.test(ui) && /uploadToSignedUrl\(/.test(ui) && /readPdfPagesInBrowser\(buf\.slice\(0\), false\)/.test(ui) && !/supabase\.from\(/.test(ui) && !/getPublicUrl|createSignedUrl/.test(ui));
    check('screen: no masked copy, CSV template or passphrase wording', !/masked cop|csv template|passphrase/i.test(ui));
    check('screen: black panels, square edges, solid status blocks', /bg: '#000'/.test(ui) && /borderRadius: 0/.test(ui) && !/borderRadius: [1-9]/.test(ui));
    // CHANGED ON PURPOSE (merge with the portal shell, 12 Dec): /tax-pack is a thin page; the menu and the statements mount live in
    // src/components/accounting-portal/ (portal-menu.js has the label, AccountingPortal.jsx renders the screen).
    var page = read('src/app/tax-pack/page.jsx') + read('src/components/accounting-portal/portal-menu.js') + read('src/components/accounting-portal/AccountingPortal.jsx');
    // CHANGED ON PURPOSE v55.83-AGW (Max 12 Dec: "There is no bank reconciliation ... it's got to be full"): the menu item leads with Bank reconciliation
    check('Tax pack page: the tab is "Bank reconciliation & statements" and renders the new screen; the old masked screen is not rendered', /\['statements', 'Bank reconciliation & statements'[,\]]/.test(page) && /<BankStatementsPortal \/>/.test(page) && !/<MonthlyBankStatements/.test(page) && /companiesFor\(acct, 'statements'\)/.test(page));
    var settings = read('src/components/SettingsTab.jsx');
    check('Settings: the switch reads "Bank statements & reconciliation", no masked / passphrase words', /area: 'statements', label: 'Bank statements & reconciliation'/.test(settings) && !/masked statements/.test(settings));
    var AA = require('../src/lib/accountant-access.js');
    check('accountant scope carries statements per company', AA.accountantScope(false, function (p) { return p === 'accountant.statements.rtm'; }, true).rtm.statements === true && AA.ACCOUNTANT_AREA_LABELS.statements === 'Bank statements & reconciliation');
    var tpRoute = read('src/app/api/accounting/tax-pack/route.js');
    check('the Tax pack report route is untouched by this build (payroll gating there stays as it is)', /monthlyStatementRequest/.test(tpRoute));
    reset();
    RPC.acct_stmt_correct_line = function (a) { return { data: { ok: true, revision: a.p_revision + 1 } }; };
    var correction = { action: 'correct_line', statement_id: U(101), revision: 4, line_id: U(303), mode: 'edit',
      expected_day: '2025-01-20', expected_minor: -2500, expected_state: null, minor: -2600, day: '2025-01-21', reason: 'Amount from the PDF' };
    check('viewers cannot edit a line', (await call('viewer', correction)).status === 403);
    check('reason required', (await call('acct', { ...correction, reason: 'no' })).status === 400);
    check('date must be in period', (await call('acct', { ...correction, day: '2025-02-01' })).status === 400);
    check('cleared line blocked', (await call('acct', { ...correction, line_id: U(301) })).status === 409);
    check('pending line blocked', (await call('acct', { ...correction, line_id: U(304) })).status === 409);
    check('foreign statement is hidden', (await call('acct', { ...correction, statement_id: U(102) })).status === 404);
    r = await call('acct', correction);
    check('only the allowed edit reaches the audited write with the verified actor', r.status === 200 &&
      rpcs('acct_stmt_correct_line').length === 1 && rpcs('acct_stmt_correct_line')[0].args.p_actor === P.acct);
    console.log('9. v55.83-AHG compare_lines: the Hub side of the comparison (read only)');
    reset();
    S.bank_transactions = [
      { id: 'bt0', date: '2024-11-02', posted_date: null, amount_abs: 5, direction: 'in', account_id: 'f1', wave_business_id: KTC, pending: false, review_status: null, name: 'Oldest feed line' },
      { id: 'bt1', date: '2025-01-03', posted_date: null, amount_abs: 1000, direction: 'in', account_id: 'f1', wave_business_id: KTC, pending: false, review_status: null, name: 'Customer deposit ref 123456789012' },
      { id: 'bt2', date: '2025-01-20', posted_date: '2025-01-21', amount_abs: 25, direction: 'out', account_id: 'f1', wave_business_id: KTC, pending: false, review_status: null, merchant_name: 'Fixture Store' },
      { id: 'bt3', date: '2025-01-22', posted_date: null, amount_abs: 7, direction: 'out', account_id: 'f1', wave_business_id: KTC, pending: true, review_status: null, name: 'Pending card' },
      { id: 'bt4', date: '2025-01-23', posted_date: null, amount_abs: 40, direction: 'out', account_id: 'f1', wave_business_id: KTC, pending: false, review_status: 'duplicate', name: 'Duplicate' },
      { id: 'bt5', date: '2025-01-10', posted_date: null, amount_abs: 99, direction: 'out', account_id: 'f2', wave_business_id: NT, pending: false, review_status: null, name: 'Nextrade line' },
    ];
    var waveNames = [
      { account_name: 'FIRST CHECKING (101)', account_type: 'Cash and Bank', debit_minor: 50000, credit_minor: 40000 },
      { account_name: 'Other Checking (303)', account_type: 'Cash and Bank', debit_minor: 1, credit_minor: 0 },
      { account_name: 'Sales', account_type: 'Income', debit_minor: 0, credit_minor: 50000 },
    ];
    var waveRows = [
      { month_start: '2025-01-01', source_row: 1, posted_date: '2025-01-04', wave_posted_date: '2025-01-02', account_name: 'FIRST CHECKING (101)', account_type: 'Cash and Bank', debit_minor: 100000, credit_minor: 0, description: 'Deposit 123456789', other_accounts: 'Sales', wave_transaction_id: 'wt1', customer: 'Fixture Customer' },
      { month_start: '2025-01-01', source_row: 2, posted_date: '2025-01-04', account_name: 'Sales', account_type: 'Income', debit_minor: 0, credit_minor: 100000, description: 'Deposit', other_accounts: 'FIRST CHECKING (101)', wave_transaction_id: 'wt1' },
      { month_start: '2025-01-01', source_row: 3, posted_date: '2025-01-09', account_name: 'Other Checking (303)', account_type: 'Cash and Bank', debit_minor: 0, credit_minor: 5000, description: 'Other account', wave_transaction_id: 'wt2' },
      { month_start: '2025-01-01', source_row: 4, posted_date: '2025-01-19', account_name: 'FIRST CHECKING (101)', account_type: 'Cash and Bank', debit_minor: 0, credit_minor: 2500, description: 'Store', other_accounts: 'Supplies', wave_transaction_id: 'wt3', vendor: 'Fixture Store' },
    ];
    RPC.wave_history_ledger_totals = function (a) { return { data: a.p_to < '2025-01-01' ? waveNames.map(function (r) { return Object.assign({}, r, { debit_minor: r.debit_minor / 10, credit_minor: r.credit_minor / 10 }); }) : waveNames }; };
    RPC.wave_history_ledger_lines = function (a) { return { data: waveRows.filter(function (r) { return r.posted_date >= a.p_from && r.posted_date <= a.p_to; }) }; };
    S.acct_stmt_feed = S.bank_transactions;
    r = await call('acct', { action: 'compare_lines', statement_id: U(101) });
    var hubIds = (r.j.hub || []).map(function (l) { return l.id; });
    check('KTC 2025 → the Hub side is KTC’s Wave record of THIS account only (last 3 digits, the other account and the income side left out)', r.status === 200 && r.j.source === 'wave' && r.j.wave_accounts.join() === 'FIRST CHECKING (101)' && hubIds.join() === 'w:2025-01-01:1,w:2025-01-01:4', r.j);
    var w1 = (r.j.hub || [])[0] || {};
    check('a Wave line: + money in, its category (the other side), long numbers cut to the last 4, its Wave date kept for "date changed"', w1.amount === 100000 && w1.category === 'Sales' && /Fixture Customer · Deposit ••6789/.test(w1.text) && w1.ref.wave_date === '2025-01-02' && w1.ref.wave_transaction_id === 'wt1', w1);
    check('the Hub balance the day before: the Wave record up to 2024-12-31 for that account', r.j.hub_opening === 1000 && /up to 2024-12-31/.test(r.j.hub_opening_words), r.j.hub_opening);
    check('beside it, the bank feed as a cross-check: pending and duplicate lines left out, and the day the feed starts', (r.j.cross || []).map(function (l) { return l.id + ':' + l.amount + ':' + l.date; }).join() === 'bt1:100000:2025-01-03,bt2:-2500:2025-01-21' && r.j.cross_from === '2024-11-02', r.j.cross);
    check('the window: the statement ±10 days compared line by line (v55.83-AHH: the Hub is read 45 days around, to find a line dated in another month)', r.j.window.from === '2024-12-22' && r.j.window.to === '2025-02-10' && r.j.far.from === '2024-11-17');
    check('nothing written, nothing deleted', !CALLS.writes && CALLS.deletes === 0);
    var before = rpcs('wave_history_ledger_lines').length;
    r = await call('viewer', { action: 'compare_lines', statement_id: U(101) });
    check('a Tax pack Reports person (no payroll right: may not open the PDF) → 403, the Wave record is not read', r.status === 403 && rpcs('wave_history_ledger_lines').length === before);
    r = await call('nobody', { action: 'compare_lines', statement_id: U(101) });
    check('nobody → 403', r.status === 403);
    r = await call('acct', { action: 'compare_lines', statement_id: U(103) });
    check('a private account without the private switch → refused, nothing shown', (r.status === 403 || r.status === 404) && !r.j.hub);
    r = await call('super', { action: 'compare_lines', statement_id: U(102) });
    check('Nextrade → the Hub bank feed only (KTC’s Wave record is never read for another company)', r.status === 200 && r.j.source === 'feed' && (r.j.hub || []).map(function (l) { return l.id; }).join() === 'bt5' && r.j.cross.length === 0);
    waveNames.push({ account_name: 'SECOND SAVINGS (101)', account_type: 'Cash and Bank', debit_minor: 0, credit_minor: 0 });
    r = await call('acct', { action: 'compare_lines', statement_id: U(101) });
    check('two different Wave accounts end in the same digits → no guessing: the bank feed is used and the screen says why', r.status === 200 && r.j.source === 'feed' && r.j.wave_why === 'ambiguous' && (r.j.hub || []).map(function (l) { return l.id; }).join() === 'bt1,bt2', r.j);
    r = await call('acct', { action: 'compare_lines', statement_id: 'not-a-uuid' });
    check('a bad statement id → 400', r.status === 400);

    console.log('10. v55.83-AHH: fix a Wave line from a statement, reconcile on the Wave record / with a note');
    function keys(a) { return Object.keys(a || {}).sort().join(); }
    var nBefore = CALLS.rpc.length;
    r = await call('viewer', { action: 'fix_date', statement_id: U(101), wave_transaction_id: 'wt1', counts_on: '2025-01-05', reason: 'Fixture reason long enough' });
    check('a Tax pack Reports person cannot fix (403), nothing sent to the database', r.status === 403 && rpcs('wave_stmt_fix_date').length === 0);
    r = await call('payview', { action: 'fix_exclude', statement_id: U(101), wave_transaction_id: 'wt1', reason: 'Fixture reason long enough' });
    check('a payroll reader without the reconcile right cannot fix either', r.status === 403 && rpcs('wave_stmt_fix_exclude').length === 0);
    r = await call('super', { action: 'fix_date', statement_id: U(102), wave_transaction_id: 'wt1', counts_on: '2025-01-05', reason: 'Fixture reason long enough' });
    check('Nextrade (not KTC’s Wave record) → refused before the database', r.status === 409 && rpcs('wave_stmt_fix_date').length === 0);
    r = await call('acct', { action: 'fix_date', statement_id: U(101), wave_transaction_id: 'wt1', counts_on: '2025-01-05', reason: 'short' });
    check('a reason under 10 characters → 400, nothing sent', r.status === 400 && r.j.code === 'reason' && rpcs('wave_stmt_fix_date').length === 0);
    r = await call('acct', { action: 'fix_date', statement_id: U(101), wave_transaction_id: 'wt 1; drop', counts_on: '2025-01-05', reason: 'Fixture reason long enough' });
    check('a bad Wave line id → 400, nothing sent', r.status === 400 && rpcs('wave_stmt_fix_date').length === 0);
    r = await call('acct', { action: 'fix_date', statement_id: U(101), wave_transaction_id: 'wt1', counts_on: '2025-13-45', reason: 'Fixture reason long enough' });
    check('a bad date → 400, nothing sent', r.status === 400 && rpcs('wave_stmt_fix_date').length === 0);
    RPC.wave_stmt_fix_date = function () { return { data: { ok: true, fix_id: 7, from: '2025-01-04', to: '2025-01-05', lines: [{ account: 'FIRST CHECKING (101)', date: '2025-01-04', debit_minor: 100000, credit_minor: 0, description: 'Deposit 123456789' }] } }; };
    r = await call('acct', { action: 'fix_date', statement_id: U(101), wave_transaction_id: 'wt1', counts_on: '2025-01-05', reason: 'Fixture reason long enough', p_private: true, p_actor: P.super });
    var fd = rpcs('wave_stmt_fix_date')[0];
    check('the accountant changes a date: one call, exactly the database’s argument names, the sign-in’s person, private as their switch says',
      r.status === 200 && r.j.fix_id === 7 && fd && keys(fd.args) === 'p_actor,p_counts_on,p_not_before,p_private,p_reason,p_statement,p_wave_transaction' && fd.args.p_actor === P.acct && fd.args.p_private === false &&
      fd.args.p_statement === U(101) && fd.args.p_wave_transaction === 'wt1' && fd.args.p_counts_on === '2025-01-05', [r.j, fd]);
    check('the answer has the line with long numbers cut, and nothing else of the record', r.j.lines.length === 1 && Object.keys(r.j.lines[0]).sort().join() === 'account,credit_minor,date,debit_minor', r.j.lines);
    RPC.wave_stmt_fix_date = function () { return { data: { ok: false, error: 'month_reconciled', period_from: '2025-02-01', period_to: '2025-02-28', last_four: '9876543210101' } }; };
    r = await call('acct', { action: 'fix_date', statement_id: U(101), wave_transaction_id: 'wt1', counts_on: '2025-02-02', reason: 'Fixture reason long enough' });
    check('a date inside a reconciled statement → 409 that names the statement (last 4 only) and says to reopen it first', r.status === 409 && /account ••0101, 2025-02-01 to 2025-02-28\)\. Reopen that statement first\. Nothing was changed\./.test(r.j.error) && !/98765/.test(r.j.error), r.j);
    RPC.wave_stmt_fix_date = function () { return { data: null, error: { message: 'canceling statement due to statement timeout' } }; };
    r = await call('acct', { action: 'fix_date', statement_id: U(101), wave_transaction_id: 'wt1', counts_on: '2025-01-05', reason: 'Fixture reason long enough' });
    check('a lost answer is never "Nothing was changed": it says to Check again first', r.status === 502 && r.j.lost === true && !/Nothing was changed/.test(r.j.error), r.j);
    delete RPC.wave_stmt_fix_date;
    r = await call('acct', { action: 'fix_date', statement_id: U(101), wave_transaction_id: 'wt1', counts_on: '2025-01-05', reason: 'Fixture reason long enough' });
    check('the database step not installed → 503 naming the SQL file', r.status === 503 && r.j.code === 'not_installed' && /v55-83-AHH-statement-fixes\.sql/.test(r.j.error), r.j);
    r = await call('acct', { action: 'fix_exclude', statement_id: U(101), wave_transaction_id: 'wt1', keep_transaction_id: 'wt1', reason: 'Fixture reason long enough' });
    check('take out: the line to keep cannot be the same line → 400, nothing sent', r.status === 400 && rpcs('wave_stmt_fix_exclude').length === 0);
    RPC.wave_stmt_fix_exclude = function () { return { data: { ok: true, fix_id: 8, lines: [] } }; };
    r = await call('acct', { action: 'fix_exclude', statement_id: U(101), wave_transaction_id: 'wt3', keep_transaction_id: 'wt1', reason: 'Fixture reason long enough' });
    var fe = rpcs('wave_stmt_fix_exclude')[0];
    check('take out: exactly the database’s argument names, with the line to keep', r.status === 200 && fe && keys(fe.args) === 'p_actor,p_keep_transaction,p_not_before,p_private,p_reason,p_statement,p_wave_transaction' && fe.args.p_keep_transaction === 'wt1' && fe.args.p_wave_transaction === 'wt3', fe);
    r = await call('acct', { action: 'fix_undo', statement_id: U(101), fix_id: 'abc', reason: 'Fixture reason long enough' });
    check('undo: a bad fix id → 400', r.status === 400 && rpcs('wave_stmt_fix_undo').length === 0);
    RPC.wave_stmt_fix_undo = function () { return { data: { ok: false, error: 'not_newest' } }; };
    r = await call('acct', { action: 'fix_undo', statement_id: U(101), fix_id: 8, reason: 'Fixture reason long enough' });
    var fu = rpcs('wave_stmt_fix_undo')[0];
    check('undo: exactly the database’s argument names; a later fix still in place → 409 "Undo that one first"', r.status === 409 && fu && keys(fu.args) === 'p_actor,p_fix,p_not_before,p_private,p_reason,p_statement' && fu.args.p_fix === 8 && /Undo that one first/.test(r.j.error), [r.j, fu]);
    r = await call('acct', { action: 'reconcile_wave', statement_id: U(101) });
    check('reconcile on the Wave record without the revision → 400', r.status === 400 && rpcs('acct_stmt_reconcile_wave').length === 0);
    waveNames.pop(); // back to one Wave account ending in 101
    RPC.acct_stmt_reconcile_wave = function () { return { data: { ok: false, error: 'wave_difference', opening: 1000, wave_opening: 1000, closing: 2000, wave_closing: 2500 } }; };
    r = await call('acct', { action: 'reconcile_wave', statement_id: U(101), revision: 4, names: ['SOMETHING ELSE (101)'] });
    var rw = rpcs('acct_stmt_reconcile_wave')[0];
    check('reconcile on the Wave record: the Wave names are found on the server (the browser’s are ignored); argument names exact', rw && keys(rw.args) === 'p_actor,p_names,p_private,p_revision,p_statement' && rw.args.p_names.join() === 'FIRST CHECKING (101)' && rw.args.p_revision === 4, rw);
    check('…a difference → 409 with both closings and the difference', r.status === 409 && /closing 25\.00/.test(r.j.error) && /closing difference −5\.00/.test(r.j.error) && r.j.closing_difference === -500, r.j);
    S.acct_stmt_statements.push({ id: U(105), company_id: KTC, account_key: 'card:0404:cardtestbank', period_from: '2025-01-01', period_to: '2025-01-31', status: 'open', revision: 1 });
    r = await call('acct', { action: 'reconcile_wave', statement_id: U(105), revision: 1 });
    check('no Wave account for this card → refused before the database', r.status === 409 && r.j.code === 'wave_account' && rpcs('acct_stmt_reconcile_wave').length === 1, r.j);
    r = await call('acct', { action: 'reconcile_note', statement_id: U(101), revision: 4, note: 'too short' });
    check('reconcile with a note: under 20 characters → 400, nothing sent', r.status === 400 && rpcs('acct_stmt_reconcile_note').length === 0);
    RPC.acct_stmt_reconcile_note = function () { return { data: { ok: true, revision: 5 } }; };
    r = await call('acct', { action: 'reconcile_note', statement_id: U(101), revision: 4, note: 'Fixture: the bank fee is booked next month on purpose', hub_closing: 1234, source: 'wave' });
    var rn = rpcs('acct_stmt_reconcile_note')[0];
    check('reconcile with a note: exactly the database’s argument names; the Hub closing and the source sent', r.status === 200 && rn && keys(rn.args) === 'p_actor,p_hub_closing,p_note,p_private,p_revision,p_source,p_statement' && rn.args.p_hub_closing === 1234 && rn.args.p_source === 'wave', rn);
    r = await call('viewer', { action: 'reconcile_note', statement_id: U(101), revision: 4, note: 'Fixture: the bank fee is booked next month on purpose' });
    check('…not for a view-only person', r.status === 403 && rpcs('acct_stmt_reconcile_note').length === 1);
    RPC.wave_stmt_fix_list = function () { return { data: { ok: true, fixes: [{ id: 8, kind: 'exclude', wave_transaction_id: 'wt3', undo_of: null, before: {}, after: {}, reason: 'Duplicate of ref 123456789012', fixed_by_name: 'Outside Accountant', fixed_at: '2026-12-13T08:00:00Z', undone: false, can_undo: true,
      lines: [{ account: 'FIRST CHECKING (101)', type: 'Cash and Bank', date: '2025-01-19', debit_minor: 0, credit_minor: 2500, description: 'Store 123456789' }] }] } }; };
    r = await call('acct', { action: 'compare_lines', statement_id: U(101) });
    check('compare_lines: the fixes made from this statement (long numbers cut), what may be done, the Hub read 45 days around',
      r.status === 200 && r.j.fixes.length === 1 && /••9012/.test(r.j.fixes[0].reason) && !/123456789012/.test(JSON.stringify(r.j.fixes)) && r.j.fix_sql === true &&
      r.j.far.from === '2024-11-17' && r.j.far.to === '2025-03-17' && Array.isArray(r.j.own_accounts) && r.j.own_accounts.indexOf('FIRST CHECKING (101)') >= 0, r.j);
    check('…a 2025 statement: no fix buttons and no Wave reconcile (the 2025 archive is the record there; fixes are for 1 Jan – 31 Oct 2026)', r.j.can_fix === false && r.j.can_reconcile_wave === false && r.j.fix_range.from === '2026-01-01' && r.j.fix_range.to === '2026-10-31');
    delete RPC.wave_stmt_fix_list;
    r = await call('acct', { action: 'compare_lines', statement_id: U(101) });
    check('compare_lines without the database step: no fix buttons (fix_sql false), the comparison still works', r.status === 200 && r.j.fix_sql === false && r.j.can_fix === false && r.j.source === 'wave', r.j);
    check('section 10 wrote nothing through tables, deleted nothing', !CALLS.writes && CALLS.deletes === 0 && CALLS.rpc.length > nBefore);
    reset();
    var extra = 'bc_' + '1'.repeat(32);
    var extra2 = 'bc_' + '2'.repeat(32);
    S.acct_bank_companies = [{ id: extra, label: 'First Added LLC' }, { id: extra2, label: 'Second Added LLC' }];
    ACCOUNTS.push(Object.assign({}, ACCOUNTS[0], { company_id: extra, is_private: true, feed_ids: ['extra-feed'] }));
    var customStart = { action: 'upload_start', company: extra, account_key: ACCOUNTS[0].account_key,
      period_from: '2025-01-01', period_to: '2025-01-31', bytes: 1024, sha256: '2'.repeat(64) };
    r = await call('super', {action: 'grid'});
    check('added company has a distinct private account despite matching KTC mask', r.status===200 && r.j.companies.some(c => c.name==='First Added LLC') &&
      r.j.accounts.some(a => a.company===extra && a.account_key===customStart.account_key));
    r = await call('acct', { action: 'scope' });
    check('KTC permissions do not reveal added companies', r.status===200 && !r.j.companies.some(c => c.key===extra));
    check('accountants cannot access private bank links', (await call('acct',{action:'private_bank_links'})).status===403);
    check('accountants cannot create companies', (await call('acct',{action:'add_company',name:'Demo LLC'})).status===403);
    check('reserved name refused', (await call('super',{action:'add_company',name:'  kTc  '})).status===400);
    check('directory must recognize the company', (await call('super',{...customStart,company:'bc_'+'9'.repeat(32)})).status===403);
    check('accountant upload into private company refused', (await call('acct',customStart)).status===403);
    check('KTC statement with same key refused for another company', (await call('super',{...customStart,statement_id:U(101)})).status===404);
    r = await call('super', customStart);
    check('new PDF is scoped to the new company', r.status===200 && r.j.path.startsWith(extra+'/'),r.j);
    S.acct_stmt_files=[{id:U(231),statement_id:U(101),company_id:extra,account_key:customStart.account_key,storage_path:extra2+'/'+U(231)+'.pdf',bytes:1024}];
    check('PDF owned by a different added company cannot open', (await call('super',{action:'open_start',file_id:U(231)})).status===409);
    check('accountant cannot open private PDF by ID', (await call('acct',{action:'open_start',file_id:U(231)})).status===404);
  } catch (e) { failN++; console.log('  ✗ FAIL: threw ' + (e && e.stack)); }
  try { fs.unlinkSync(stubPath); } catch (e) {}
  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})();

// Tax pack access (Max, 5 Dec 2026: "allow people to log in and see the accounting ... like my accountant, without seeing anything else
// on the hub. And also specific to specific companies, for the tax purposes.")
// PROVES, on the REAL code (sign-in service and database are in-memory stand-ins; no network, no live data, no SQL):
//   1. the accountant fence: every Hub API route path, walked from src/app/api, refuses an 'accountant' sign-in in the shared sign-in check
//      (bank-visibility authorizeBankIdentity → verifiedCaller / waveCaller / notifySender / ledgerly / plaid / backups ...) except the Tax pack;
//   2. assertPermission (the permission check almost every route uses) refuses an accountant for EVERY permission named in src — even with that
//      permission AND Tax pack: View switched on — while a team member with the same switches passes (so the refusal is the role);
//   3. requireUser (phone, WhatsApp, Ask, Wave History, image / social / SEO helpers) refuses an accountant; transcribe / tts check too;
//   4. every route is classified: fenced / machine-only (secret, signature, scheduler token) / OPEN (no sign-in check at all — the same for
//      anyone on the internet, listed for the GM). A NEW route that is none of these fails this test;
//   5. per-company switches, Settings block, page picker and the guard SQL file.
var fs = require('fs');
var path = require('path');
var Module = require('module');
require('sucrase/register');

var ROOT = path.join(__dirname, '..');
var pass = 0, fail = 0;
function check(name, ok, info) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (info !== undefined ? '  → ' + JSON.stringify(info).slice(0, 600) : '')); } }
function read(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }

var AUTH = '11111111-2222-4333-8444-555555555555';
var PROF = '66666666-7777-4888-8999-aaaaaaaaaaaa';
var TOKEN = 'eyJhbGciOiJIUzI1NiJ9.YWNjb3VudGFudA.sig-acct';
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://db.test';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-test';
var ENV = process.env;

// ---- in-memory Supabase stand-in: sign-in ok for AUTH, maps to PROF, users / module_permissions from `state`
var state = { role: 'accountant', grants: [], usersError: false, rpcError: false };
function builder(table) {
  var q = {};
  function rows() {
    if (table === 'users') { return state.usersError ? null : [{ id: PROF, role: state.role }]; }
    if (table === 'module_permissions') { return state.grants.map(function (g) { return { module_name: g, has_access: true }; }); }
    return [];
  }
  ['select', 'eq', 'in', 'order', 'neq', 'is', 'gte', 'lte'].forEach(function (m) { q[m] = function () { return q; }; });
  q.limit = function () { return q; };
  q.maybeSingle = function () { var r = rows(); return Promise.resolve(r === null ? { data: null, error: { message: 'down' } } : { data: r[0] || null, error: null }); };
  q.then = function (res, rej) { var r = rows(); return Promise.resolve(r === null ? { data: null, error: { message: 'down' } } : { data: r, error: null }).then(res, rej); };
  return q;
}
var fakeDb = {
  auth: { getUser: function (t) { return Promise.resolve(t === TOKEN ? { data: { user: { id: AUTH } }, error: null } : { data: { user: null }, error: { message: 'bad' } }); } },
  rpc: function (name) { if (state.rpcError) { return Promise.resolve({ data: null, error: { message: 'down' } }); } return Promise.resolve(name === 'bank_visibility_profile_for_identity' ? { data: [{ profile_id: PROF }], error: null } : { data: null, error: { message: 'no' } }); },
  from: function (t) { return builder(t); },
};
function createClient() { return fakeDb; }
global.__FENCE_FAKE_CLIENT = createClient;

// phone-auth builds its client from ./no-store-db — point that at the stand-in (written to this folder, removed at the end)
var stubPath = path.join(__dirname, '.tax-pack-access-nostore-stub.js');
fs.writeFileSync(stubPath, 'module.exports = { createNoStoreClient: function () { return global.__FENCE_FAKE_CLIENT.apply(null, arguments); } };\n');
var noStorePath = path.join(ROOT, 'src', 'lib', 'no-store-db.js');
var origResolve = Module._resolveFilename;
Module._resolveFilename = function () { var r = origResolve.apply(this, arguments); return r === noStorePath ? stubPath : r; };

var fence = require('../src/lib/accountant-fence.js');
var BV = require('../src/lib/bank-visibility.js');
var SP = require('../src/lib/server-permissions.js');
var VC = require('../src/lib/verified-caller.js');
var PA = require('../src/lib/phone-auth.js');
var TPR = require('../src/lib/tax-pack-reports.js');

function req(p, method) { return new Request('https://hub.test' + p, { method: method || 'GET', headers: { authorization: 'Bearer ' + TOKEN } }); }

// every API route path in the Hub, from the files
function routeFiles(dir) {
  var out = [];
  fs.readdirSync(dir, { withFileTypes: true }).forEach(function (e) {
    var p = path.join(dir, e.name);
    if (e.isDirectory()) { out = out.concat(routeFiles(p)); } else if (e.name === 'route.js') { out.push(p); }
  });
  return out;
}
var FILES = routeFiles(path.join(ROOT, 'src', 'app', 'api')).sort();
function apiPath(f) { return '/' + path.relative(path.join(ROOT, 'src', 'app'), path.dirname(f)).split(path.sep).join('/').replace(/\[[^\]]+\]/g, 'x'); }
var PATHS = FILES.map(apiPath);
var TAX_PACK_API = '/api/accounting/tax-pack';
// Accountant access (5 Dec, GM go on Max's ask: bank transactions + categories per company) — the second route the fence opens.
// Changed on purpose: the checks below used to say "the Tax pack only"; they now say "exactly these two routes". The new route checks
// every company switch itself (test-v55-83-accountant-access.js).
var ACCOUNTANT_API = '/api/accounting/accountant';
// 6 Dec (Max: "also available for ... accountant permission"): the archived books route is the third — it checks the Tax pack company
// switch per book and payroll itself (test-v55-83-ktc-wave-archive.js).
var ARCHIVE_API = '/api/accounting/ktc-wave-archive';
var ORIGINAL_API = '/api/accounting/monthly-statement-original';
// 12 Dec (Accounting portal Build 1): bank statements & reconciliation — its own per-company switches decide the rest
var STATEMENTS_API = '/api/accounting/statements';
var OPEN_TO_ACCOUNTANT = [TAX_PACK_API, ACCOUNTANT_API, ARCHIVE_API, ORIGINAL_API, STATEMENTS_API];

// ---- route classification (step 2 of the GM job: list every route that lets someone in without the shared sign-in check)
var FENCED_RE = /assertPermission|authorizeBank[A-Za-z]*|taxPackIdentity|authorizeMonthlyStatementAccount|verifiedCaller|waveCaller|notifySender|authorizeLedgerly|authorizePlaidOperation|createPlaidAuthorizer|requireUser|fenceSignIn|createBackupHandlers|createLedgerlyDataHandler|createBankVisibilityHandlers|authorizeWaveHistory|createUserAdminHandlers|requireSignedIn|requirePermission|from '\.\.\/_auth'|from '\.\.\/\.\.\/_auth'/;
// only a machine with a secret / signature / scheduler token gets in (never a person's sign-in)
var MACHINE_ONLY = ['/api/phone-receipt', '/api/ticket-notifications', '/api/meetings/soon', '/api/accounting/bills/inbound', '/api/accounting/clickbooks-us/rules-job', '/api/accounting/clickbooks-us/shadow-job', '/api/accounting/expense-rules/job',
  '/api/claude-handoff', '/api/commercial/worker', '/api/gmail/callback', '/api/hub-feed/product-costs', '/api/hub-feed/release-costs', '/api/ledgerly/sync', '/api/phone/call-status', '/api/phone/incoming',
  '/api/phone/outbound', '/api/phone/recording-callback', '/api/phone/transcribe-async', '/api/phone/transcribe-cron', '/api/phone/voicemail-record', '/api/releases/worker',
  '/api/wave/sync-pull', '/api/whatsapp/webhook',
  // closed 5 Dec 2026 (Max: "Yes, close them now"): scheduler-only (CRON_SECRET) / a signed 15-minute link / a 410 stub that serves nothing
  '/api/social/dispatch', '/api/gmail/connect', '/api/plaid/match',
  // 10 Dec 2026 (Max: "Yes, build Hub link"): the warehouse Receipt Reconciliation feed, secret RECEIPT_FEED_TOKEN only, read only
  '/api/hub-feed/card-charges',
  // 28 Dec 2026 (the calendar plan, step 4): the private link of one person for the calendar of their phone. The 64 random signs in the address are the
  // secret, only their fingerprint is kept; read only, only the own entries, and an accountant's link is "not there" (test-calendar-links.cjs)
  '/api/calendar/feed/x'];
// NO sign-in check at all: the 22 routes listed here on 5 Dec were closed the same day (Max: "Yes, close them now";
// test-v55-83-close-open-routes.js walks them). The list must stay empty — a new route uses the sign-in check or a machine list on purpose.
var OPEN_NO_SIGN_IN = [];

(async function () {
  try {
    console.log('1. the fence itself');
    check('only the Tax pack, the accountant route and the archived books are open to an accountant', fence.ACCOUNTANT_ALLOWED_API.join() === OPEN_TO_ACCOUNTANT.join() && fence.accountantMayUse(req(ACCOUNTANT_API)) && !fence.accountantMayUse(req(ACCOUNTANT_API + '-x')) && fence.accountantMayUse(req(TAX_PACK_API)) && fence.accountantMayUse(req(TAX_PACK_API + '/')) && !fence.accountantMayUse(req('/api/accounting/tax-pack-x')) && !fence.accountantMayUse(req('/api/accounting/bills')) && !fence.accountantMayUse(null));
    state.role = 'accountant';
    var f1 = await fence.fenceProfile(fakeDb, PROF, req('/api/accounting/bills'));
    var f2 = await fence.fenceProfile(fakeDb, PROF, req(TAX_PACK_API));
    state.role = 'team'; var f3 = await fence.fenceProfile(fakeDb, PROF, req('/api/accounting/bills'));
    state.usersError = true; var f4 = await fence.fenceProfile(fakeDb, PROF, req('/api/accounting/bills')); state.usersError = false;
    check('accountant elsewhere → 403; on the Tax pack → ok; a team member → ok; role unreadable → 503 (fails closed)', !f1.ok && f1.status === 403 && f2.ok && f3.ok && !f4.ok && f4.status === 503, [f1, f2, f3, f4]);

    console.log('2. the shared sign-in check, walked over every Hub API route (' + PATHS.length + ' routes)');
    state.role = 'accountant';
    var leaks = [], wrongMsg = [], taxPackOk = false, acctRouteOk = false, archiveOk = false, originalOk = false, statementsOk = false;
    for (var i = 0; i < PATHS.length; i++) {
      var p = PATHS[i];
      try {
        var who = await BV.authorizeBankIdentity(req(p), createClient, ENV);
        if (p === TAX_PACK_API) { taxPackOk = who && who.profileId === PROF; } else if (p === ACCOUNTANT_API) { acctRouteOk = who && who.profileId === PROF; } else if (p === ARCHIVE_API) { archiveOk = who && who.profileId === PROF; } else if (p === ORIGINAL_API) { originalOk = who && who.profileId === PROF; } else if (p === STATEMENTS_API) { statementsOk = who && who.profileId === PROF; } else { leaks.push(p); }
      } catch (e) {
        if (OPEN_TO_ACCOUNTANT.indexOf(p) >= 0) { leaks.push('REFUSED ' + p + ': ' + e.message); }
        else if (!(e.status === 403 && e.message === fence.ACCOUNTANT_REFUSED)) { wrongMsg.push(p + ' ' + e.status + ' ' + e.message); }
      }
    }
    check('the statements portal route lets the accountant in (its own per-company switches decide the rest)', statementsOk);
    check('every route outside the five explicitly permitted accountant routes refuses accountant sign-in (403)', leaks.length === 0 && wrongMsg.length === 0, { leaks: leaks, wrongMsg: wrongMsg });
    check('only the exact statement-original endpoint is allowed into its scoped authorization checks', originalOk && !fence.accountantMayUse(req(ORIGINAL_API + '-other')));
    check('the Tax pack route still lets the accountant in', taxPackOk);
    check('the accountant route lets the accountant in (its own switches decide the rest)', acctRouteOk);
    check('the archived books route lets the accountant in (its own Tax pack company + payroll switches decide the rest)', archiveOk);
    state.role = 'team'; var teamIn = 0;
    for (i = 0; i < PATHS.length; i++) { try { await BV.authorizeBankIdentity(req(PATHS[i]), createClient, ENV); teamIn++; } catch (e) { /* counted below */ } }
    check('control: a team member with the same sign-in gets through on every route (the refusal is the role)', teamIn === PATHS.length, teamIn);
    state.role = 'accountant';
    var vc = await VC.verifiedCaller(req('/api/accounting/bills', 'GET'), {}, createClient);
    check('verifiedCaller (wave / admin / commercial routes) refuses the accountant', vc.status === 403 && !vc.userId, vc);
    var vcTp = await VC.verifiedCaller(req(TAX_PACK_API), {}, createClient);
    check('verifiedCaller on the Tax pack → the accountant', vcTp.userId === PROF, vcTp);

    console.log('3. assertPermission — every permission named in src');
    var perms = {};
    (function scan(dir) {
      fs.readdirSync(dir, { withFileTypes: true }).forEach(function (e) {
        var p = path.join(dir, e.name);
        if (e.isDirectory()) { scan(p); return; }
        if (!/\.(js|jsx)$/.test(e.name)) { return; }
        var s = fs.readFileSync(p, 'utf8'); var re = /assertPermission\(\s*[^,()]+,\s*[^,()]+,\s*['"]([a-z0-9_.]+)['"]/g; var m;
        while ((m = re.exec(s))) { perms[m[1]] = 1; }
      });
    })(path.join(ROOT, 'src'));
    var nLiteral = Object.keys(perms).length;
    // + every switch the Settings page can turn on (covers the routes that pass the permission in a variable)
    var stSrc = read('src/components/SettingsTab.jsx'), stRe = /\{\s*key:\s*'([a-z0-9_.]+)',\s*label:/g, sm;
    while ((sm = stRe.exec(stSrc))) { perms[sm[1]] = 1; }
    var PERMS = Object.keys(perms).filter(function (p) { return p.indexOf('tax_pack.') !== 0; }).sort();
    check('walking ' + PERMS.length + ' permissions (' + nLiteral + ' named in route checks + every Settings switch)', nLiteral >= 30 && PERMS.length >= 70, [nLiteral, PERMS.length]);
    SP.setPermissionIdentityVerifierForTests(function () { return { profileId: PROF }; });
    state.role = 'accountant'; state.grants = PERMS.concat(['tax_pack.view', 'tax_pack.company.ktc', 'tax_pack.company.nextrade', 'tax_pack.company.rtm', 'tax_pack.payroll']);
    var let_in = [];
    for (i = 0; i < PERMS.length; i++) {
      var a = await SP.assertPermission(fakeDb, null, PERMS[i], req('/api/some/route', 'GET'));
      if (a.ok) { let_in.push(PERMS[i]); }
    }
    check('an accountant holding EVERY one of those switches + Tax pack: View is refused on every one', let_in.length === 0, let_in);
    var bal = await SP.assertPermission(fakeDb, null, 'bank_balances.view', req('/api/accounting/ledgerly', 'GET'));
    check('bank balances (own path) refuse the accountant too', !bal.ok && bal.status === 403, bal);
    var tpv = await SP.assertPermission(fakeDb, null, 'tax_pack.view', req(TAX_PACK_API, 'GET'));
    check('… but Tax pack: View itself counts for the accountant', tpv.ok === true, tpv);
    state.role = 'team'; var teamRefused = [];
    for (i = 0; i < PERMS.length; i++) { var b = await SP.assertPermission(fakeDb, null, PERMS[i], req('/api/some/route', 'GET')); if (!b.ok && PERMS[i] !== 'bank_balances.view') { teamRefused.push(PERMS[i] + ' ' + b.error); } }
    check('control: a team member with the same switches passes (so the refusal is the role, not missing switches)', teamRefused.length === 0, teamRefused);
    SP.setPermissionIdentityVerifierForTests(null);
    check('userHasPermission: an accountant counts only tax_pack.* (pnl.view / invoices.view switched on → still no)', !SP.userHasPermission({ role: 'accountant', mp: { 'pnl.view': true, 'invoices.view': true }, deny: {} }, 'pnl.view') && !SP.userHasPermission({ role: 'accountant', mp: { 'invoices.view': true }, deny: {} }, 'invoices.view') && SP.userHasPermission({ role: 'accountant', mp: { 'tax_pack.view': true }, deny: {} }, 'tax_pack.view'));

    console.log('4. requireUser (phone, WhatsApp, Ask, Wave History ...) and the two own checks');
    state.role = 'accountant'; state.grants = [];
    var ru = await PA.requireUser(req('/api/whatsapp/conversations'));
    check('requireUser refuses an accountant (no user, fenced, 403)', ru.user === null && ru.fenced === true && ru.status === 403, ru);
    state.role = 'team'; var ru2 = await PA.requireUser(req('/api/whatsapp/conversations'));
    check('control: requireUser lets a team member in', ru2.user && ru2.user.id === AUTH, ru2);
    state.role = 'accountant'; state.rpcError = true; var ru3 = await PA.requireUser(req('/api/whatsapp/conversations')); state.rpcError = false;
    check('requireUser: the role lookup failing refuses (503), never lets in', ru3.user === null && ru3.status === 503, ru3);
    var ask = read('src/app/api/ask/route.js'), clog = read('src/app/api/conversation-log/route.js');
    check('Ask + conversation log (soft sign-in routes) refuse a fenced sign-in instead of treating it as "no session"', /authResult && authResult\.fenced/.test(ask) && /auth && auth\.fenced/.test(clog));
    ['src/app/api/transcribe/route.js', 'src/app/api/tts/route.js'].forEach(function (f) {
      var s = read(f); var g = s.indexOf('auth.getUser(jwt)'); var c = s.indexOf('fenceSignIn(createClient, process.env, userId, request)');
      check(f + ': the accountant check follows its own sign-in check', g > 0 && c > g && /import \{ fenceSignIn \} from '\.\.\/\.\.\/\.\.\/lib\/accountant-fence'/.test(s));
    });
    check('user-admin (team administration) only lets in the admin ids set on the server, never an accountant', /HUB_ADMIN_AUTH_USER_IDS/.test(read('src/lib/user-admin-auth.js')));

    console.log('5. every route classified (' + FILES.length + ' files)');
    var cls = { fenced: [], machine: [], open: [], unknown: [] };
    FILES.forEach(function (f, k) {
      var p = PATHS[k]; var s = fs.readFileSync(f, 'utf8');
      // These handlers verify the Hub token directly. Warehouse session activity also accepts a signed request.
      var direct = (p === '/api/meeting-checkin' && s.includes('await db.auth.getUser(token)') && s.includes('if(error || !data?.user) return denied()') && s.includes("claims.hub_role==='accountant'")) ||
        (p === '/api/session-activity' && s.includes('await db.auth.getUser(token)') && s.includes('await verifyHubUser(request, db)') && s.includes('if (!auth) return reply') && s.includes('if (signedTime === null) return reply') && s.includes('timingSafeEqual('));
      if (p === '/api/phone-receipt') check('device receipt requires its token before recording', s.includes('receiptTokenOk(b.t, process.env) && worthTrying') && s.indexOf('recordReceipt(') > s.indexOf('receiptTokenOk('));
      if (p === '/api/ticket-notifications') check('ticket mail worker requires scheduler authorization', s.includes('if (!isCronCall(req, env)) return reply({ok:false},401)'));
      if (direct || p === TAX_PACK_API || FENCED_RE.test(s)) { cls.fenced.push(p); } else if (MACHINE_ONLY.indexOf(p) >= 0) { cls.machine.push(p); } else if (OPEN_NO_SIGN_IN.indexOf(p) >= 0) { cls.open.push(p); } else { cls.unknown.push(p); }
    });
    check('no route is unclassified (a new route must use the sign-in check, or be added to a list here on purpose)', cls.unknown.length === 0, cls.unknown);
    check('no Hub route is open with no sign-in at all (the 22 closed 5 Dec)', cls.open.length === 0 && OPEN_NO_SIGN_IN.length === 0, cls.open);
    check('the lists name only real routes that skip the shared check', MACHINE_ONLY.concat(OPEN_NO_SIGN_IN).every(function (p) { return cls.machine.indexOf(p) >= 0 || cls.open.indexOf(p) >= 0; }), MACHINE_ONLY.concat(OPEN_NO_SIGN_IN).filter(function (p) { return cls.machine.indexOf(p) < 0 && cls.open.indexOf(p) < 0; }));
    console.log('     fenced ' + cls.fenced.length + ' · machine-only ' + cls.machine.length + ' · OPEN (no sign-in at all, pre-existing) ' + cls.open.length);
    check('the page sends role accountant to /tax-pack', /profile\.role === 'accountant'[^\n]*window\.location\.replace\('\/tax-pack'\)/.test(read('src/app/page.jsx')));

    console.log('6. per-company switches');
    check('three company switches, all sensitive (never from a role, super admin only)', TPR.TP_COMPANY_PERMS.ktc === 'tax_pack.company.ktc' && TPR.TP_COMPANY_PERMS.nextrade === 'tax_pack.company.nextrade' && TPR.TP_COMPANY_PERMS.rtm === 'tax_pack.company.rtm' && ['ktc', 'nextrade', 'rtm'].every(function (k) { return SP.isSensitivePerm(TPR.TP_COMPANY_PERMS[k]) && !SP.userHasPermission({ role: 'admin', mp: {}, deny: {} }, TPR.TP_COMPANY_PERMS[k]); }));
    check('companiesAllowed: super admin all three; others only what is switched on, picker order', TPR.companiesAllowed(true).join() === 'ktc,nextrade,rtm' && TPR.companiesAllowed(false, function (p) { return p === 'tax_pack.company.rtm' || p === 'tax_pack.company.ktc'; }).join() === 'ktc,rtm' && TPR.companiesAllowed(false, function () { return false; }).length === 0 && TPR.companiesAllowed(false).length === 0);
    var route = read('src/app/api/accounting/tax-pack/route.js');
    check('route: the company is refused (403) before any report is read', route.indexOf("who.companies.indexOf(company) < 0") > 0 && route.indexOf("who.companies.indexOf(company) < 0") < route.indexOf('var r = await build('));
    check('route: shared tax identity refuses a viewer with no company before reading any report', /await taxPackIdentity\(req\)/.test(route) && /if \(!companies\.length\) \{ return \{ error: NO_COMPANY, status: 403 \}; \}/.test(read('src/lib/tax-pack-identity.js')));
    // CHANGED ON PURPOSE (accounting portal shell, 12 Dec 2026): /tax-pack is now a thin page that mounts the portal in
    // src/components/accounting-portal/, so "the page" here is the page plus the portal shell files (__tests__/helpers/accounting-portal-source.js).
    var page = require('./helpers/accounting-portal-source').portalSource(ROOT);
    // CHANGED ON PURPOSE (Codex 07:12Z scoped navigation): the buttons are the companies the chosen spot opens (sectionCompanies: the server's
    // Tax pack scope for reports, the accountant scope per area for the Data spots) — still never the full list
    check('page: company buttons come from the server (scope), not the full list', /\{secCos\.map\(function \(k\)/.test(page) && /var secCos = ready \? sectionCompanies\(section, menuCtx\) : \(allowed \|\| \[\]\)/.test(page) && page.indexOf('Object.keys(TP_COMPANIES).map(') < 0 && /fetchReport\('', 'scope'/.test(page));
    check('page: report loading and display require access to the selected company', page.includes('if (reportKey && mayOpen &&') && page.includes('res && mayOpen && res.company === company') && page.includes('ready && mayOpen && openHere'));
    check('page: whole-year Excel is gated by company access', page.includes('mayOpen && <button type="button" disabled={!!busy || !mayOpen} onClick={wholeYear}'));

    console.log('7. Settings + guard SQL');
    var st = read('src/components/SettingsTab.jsx');
    check('Settings: an Accountant row shows one "Tax pack access" block with View, KTC, Nextrade, RTM, Payroll', /u\.role === 'accountant' && \(\(\) => \{/.test(st) && st.indexOf('🧾 Tax pack access') > 0 && ['tax_pack.view', 'tax_pack.company.ktc', 'tax_pack.company.nextrade', 'tax_pack.company.rtm', 'tax_pack.payroll'].every(function (k) { return st.indexOf("{ key: '" + k + "', label: ") > 0; }));
    check('Settings: the boxes use the same switch as everywhere (togglePermission, super admin only)', /onChange=\{\(\) => togglePermission\(u\.id, b\.key, has\)\}/.test(st) && /disabled=\{!isSuperAdmin\}/.test(st));
    check('Settings: the three company switches are marked super-admin-only', /'tax_pack\.company\.ktc': true, 'tax_pack\.company\.nextrade': true, 'tax_pack\.company\.rtm': true/.test(st));
    var sql = read('sql/tax-pack-company-guard.sql');
    var names = ['pnl.view_margin', 'accounting.view_totals', 'bank.view_private', 'permissions.grant_sensitive', 'bank.add_transactions', 'invoice.delete', 'advances.manage', 'tax_pack.view', 'tax_pack.payroll', 'tax_pack.company.ktc', 'tax_pack.company.nextrade', 'tax_pack.company.rtm'];
    var inList = (sql.match(/NEW\.module_name IN \(([^)]*)\)/) || [])[1] || '';
    check('guard SQL: all 9 names guarded today kept + the 3 company switches (12)', names.every(function (n) { return inList.indexOf("'" + n + "'") >= 0; }) && (inList.match(/'/g) || []).length === 24, inList);
    check('guard SQL: add-only (no drop / delete / update / truncate / revoke)', !/\b(drop|delete|update|truncate|revoke)\b/i.test(sql.replace(/--[^\n]*/g, '').replace(/'[^']*'/g, "''")));
  } catch (e) {
    fail++; console.log('  ✗ test crashed: ' + (e && e.stack || e));
  }
  try { fs.unlinkSync(stubPath); } catch (e) {}
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();

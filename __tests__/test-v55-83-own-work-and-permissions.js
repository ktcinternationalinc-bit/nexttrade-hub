// Max 9 Dec 2026 — who sees what:
//  (1) "In the work feed, I should only see the stuff that's associated to me that I've become either a backup or I'm the main person
//      ... I only see my stuff."  → the REAL WorkFeed shows, and asks the server for, only the tasks the person owns.
//  (2) "They shouldn't see anything dealing with the Egyptian business if they don't have the Egyptian treasury link ... It should be
//      all closed up or not included." + "the AR and overdue invoices on the top part ... only for someone who has super admin or has
//      the specific Egyptian accounting."  → one rule (egyptAccess) on the Home screen and the feed.
//  (3) "managerial accounting insight ... has to be a new permission" (U.S. side) → All Invoices: Invoiced / Paid in period /
//      Still open show Restricted; Books: Still open is Restricted and not sent by the server.
// Run: node __tests__/test-v55-83-own-work-and-permissions.js
var fs = require('fs'); var path = require('path'); var Module = require('module');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
function stub(file, exp) { var id = require.resolve(file); var m0 = new Module(id); m0.filename = id; m0.loaded = true; m0.exports = exp; require.cache[id] = m0; }
function src(f) { return fs.readFileSync(path.join(root, f), 'utf8'); }
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 700))); }

stub('@supabase/supabase-js', { createClient: function () { return {}; } });
stub(path.join(root, 'src/components/InboundCostMappingsPanel.jsx'), { __esModule: true, default: function () { return null; } });

// ── fake server behind hubFetch ──
var srv = { calls: [], bills: [], packages: [], assignments: null, assignmentsFail: false };
stub(path.join(root, 'src/lib/hub-fetch.js'), { hubFetch: function (url, opts) {
  if (url.indexOf('/api/work-feed/assignments') >= 0) {
    if (srv.assignmentsFail) { return Promise.reject(new Error('down')); }
    return Promise.resolve({ status: 200, json: function () { return Promise.resolve(srv.assignments || { ok: true, tasks: {}, names: {} }); } });
  }
  var b = JSON.parse(opts.body); srv.calls.push({ url: url, action: b.action, user: b.user_id });
  var j = url.endsWith('/order-monitor') ? { ok: true, source: 'nextrade-live', taskKeys: [], tasks: [], resolved: [] }
    : url.indexOf('/bills') >= 0 ? { ok: true, bills: srv.bills } : { ok: true, packages: srv.packages, funding_open: [] };
  return Promise.resolve({ status: 200, json: function () { return Promise.resolve(j); } });
} });

// ── hook driver (same idea as the lifecycle test) ──
var React = require(path.join(root, 'node_modules/react'));
var H;
function freshHooks() { H = { states: [], effects: [], refs: [], idx: 0, dirty: false, pending: [] }; }
freshHooks();
React.useState = function (init) { var i = H.idx++; if (!(i in H.states)) { H.states[i] = typeof init === 'function' ? init() : init; } return [H.states[i], function (v) { H.states[i] = typeof v === 'function' ? v(H.states[i]) : v; H.dirty = true; }]; };
React.useEffect = function (fn, deps) { var i = H.idx++; var prev = H.effects[i]; var changed = !prev || !deps || deps.some(function (d, k) { return d !== prev.deps[k]; }); if (changed) { H.effects[i] = { deps: deps }; H.pending.push(fn); } };
React.useRef = function (init) { var i = H.idx++; if (!(i in H.refs)) { H.refs[i] = { current: init }; } return H.refs[i]; };
React.useMemo = function (fn) { return fn(); };

var WF = require(path.join(root, 'src/components/WorkFeed.jsx'));
var props = {}; var out = null; var Comp = WF.WorkFeedView;
function render() { H.idx = 0; H.pending = []; out = Comp(props); var fx = H.pending; H.pending = []; fx.forEach(function (f) { f(); }); }
async function flush() { render(); for (var i = 0; i < 40; i++) { await new Promise(function (r) { setImmediate(r); }); if (H.dirty) { H.dirty = false; render(); i = 0; } } }
// the rendered tree → its words, its group keys and its test ids (host elements only; child components are not entered)
function walk(node, acc) {
  if (node == null || node === false || node === true) { return acc; }
  if (typeof node === 'string' || typeof node === 'number') { acc.text.push(String(node)); return acc; }
  if (Array.isArray(node)) { node.forEach(function (n) { walk(n, acc); }); return acc; }
  if (node.props) {
    if (node.props['data-feed-group']) { acc.groups.push(node.props['data-feed-group']); }
    if (node.props['data-testid']) { acc.ids.push(node.props['data-testid']); }
    if (node.props['data-insight-total']) { acc.totals[node.props['data-insight-total']] = walk(node.props.children, { text: [], groups: [], ids: [], totals: {} }).text.join(''); }
    walk(node.props.children, acc);
  }
  return acc;
}
function seen() { return walk(out, { text: [], groups: [], ids: [], totals: {} }); }
function lists() { return srv.calls.filter(function (c) { return c.action === 'list'; }); }

var BILL = { id: 'b1', vendor_name: 'Kronos', bill_number: '14746', status: 'OPEN', record_status: 'active', validation_status: 'pending', created_at: '2026-11-20', due_date: '2026-12-30', total_amount: 500, open: 500 };
var WIRE = { id: 'w1', label: 'Wire 7', payee_name: 'AMB', bills: 1, total: 900, status: 'awaiting_1st', created_at: '2026-12-01', signer_ids: [] };
var BOTH = { 'accounting.clickbooks.access': true, 'bills.manage': true, 'bills.view': true, 'wires.view': true, 'wires.signoff': true };

(async function () {
  console.log('1 — the work feed shows only my own work (main person or backup)');
  // pure helpers
  var full = WF.feedAccess(false, BOTH, 'team');
  var none = WF.mineOnlyAccess(full, {});
  check('1a: owning nothing → nothing is asked for (no bills, wires, costs, shipping, inbound, orders, invoices)', none.any === false && !none.canBills && !none.canWires && none.orderKeys.length === 0, none);
  var bOnly = WF.mineOnlyAccess(full, { bill_validate: 'primary' });
  check('1b: owning one bill task → the bill and wire lists are read, the perms are untouched', bOnly.canBills === true && bOnly.any === true && bOnly.perms.signoff === true);
  check('1c: owning a task my switches do not open adds nothing', WF.mineOnlyAccess(WF.feedAccess(false, {}, 'team'), { bill_validate: 'primary' }).any === false);
  check('1d: a backup counts exactly like the main person', WF.mineOnlyAccess(full, { wire_sign: 'backup' }).canWires === true);
  var un = WF.noOwnerTasks({ tasks: { bill_validate: { primary: 'x' }, wire_sign: { backup: 'y' } } }).map(function (t) { return t.key; });
  check('1e: tasks nobody owns are named for the people who assign work — owned ones (main OR backup) are not, later (not live) ones are not', un.indexOf('bill_validate') < 0 && un.indexOf('wire_sign') < 0 && un.indexOf('bill_flags') >= 0 && un.indexOf('collections') < 0, un);

  // the real feed: one bill to validate + one wire to sign on the server; I own only the bill task
  srv.bills = [BILL]; srv.packages = [WIRE];
  srv.assignments = { ok: true, tasks: { bill_validate: { primary: 'u-me', backup: null }, wire_sign: { primary: 'u-other', backup: null } }, names: { 'u-other': 'Other Person' } };
  props = { userProfile: { id: 'u-me', role: 'team' }, modulePerms: BOTH, isSuperAdmin: false, invoices: [], invoicesStatus: null };
  await flush();
  var s = seen();
  check('1f: my own group (Bills to validate) is on my feed', s.groups.indexOf('bill_validate') >= 0, s.groups);
  check('1g: the wire somebody else owns is NOT on my feed, although my switches would open it', s.groups.indexOf('wire_sign') < 0 && s.text.join(' ').indexOf('Wire 7') < 0, s.groups);
  check('1h: To do counts only my own work (1, not 2)', s.text.join('|').indexOf('|To do|1|') >= 0 || /To do\|1\b/.test(s.text.join('|')), s.text.slice(0, 40));
  check('1i: the heading says it is only my own work', s.text.join(' ').indexOf('Only the work you are the main person or backup for') >= 0);

  // I am the BACKUP on the wire task → it shows
  freshHooks(); srv.calls = [];
  srv.assignments = { ok: true, tasks: { wire_sign: { primary: 'u-other', backup: 'u-me' } }, names: { 'u-other': 'Other Person' } };
  await flush(); s = seen();
  check('1j: as the backup I see that work; the bill task I do not own is gone', s.groups.indexOf('wire_sign') >= 0 && s.groups.indexOf('bill_validate') < 0, s.groups);

  // I own nothing → no list is even requested
  freshHooks(); srv.calls = [];
  srv.assignments = { ok: true, tasks: { bill_validate: { primary: 'u-other', backup: null } }, names: {} };
  await flush(); s = seen();
  check('1k: owning nothing → the server is not asked for any list (AJH: only the small question about bills this person entered with no file)', lists().length === 0 && srv.calls.every(function (c) { return c.url !== '/api/accounting/bills' || c.action === 'missing_files'; }), srv.calls);
  check('1l: … no group is drawn and the feed says no work is assigned to me', s.groups.length === 0 && s.ids.indexOf('feed-nothing-assigned') >= 0, s.ids);

  // who owns what could not be read → nothing shown, said plainly (never everybody's work)
  freshHooks(); srv.calls = []; srv.assignmentsFail = true;
  await flush(); s = seen();
  check('1m: owners could not be read → no list requested, no group drawn, and the feed says so', lists().length === 0 && s.groups.length === 0 && s.ids.indexOf('feed-owners-unread') >= 0, { ids: s.ids, calls: srv.calls });
  srv.assignmentsFail = false;

  // an admin (may assign work) is told which live tasks have no owner
  freshHooks(); srv.calls = [];
  srv.assignments = { ok: true, tasks: { bill_validate: { primary: 'u-me', backup: null } }, names: {} };
  props = { userProfile: { id: 'u-me', role: 'admin' }, modulePerms: BOTH, isSuperAdmin: false, invoices: [], invoicesStatus: null };
  await flush(); s = seen();
  check('1n: an admin sees "Nobody owns: …" with the unowned tasks (names only) and a Pick owners button', s.ids.indexOf('feed-no-owner') >= 0 && s.text.join(' ').indexOf('Wires to sign') >= 0 && s.text.join(' ').indexOf('Pick owners') >= 0, s.ids);
  freshHooks(); srv.calls = [];
  props = { userProfile: { id: 'u-me', role: 'team' }, modulePerms: BOTH, isSuperAdmin: false, invoices: [], invoicesStatus: null };
  await flush(); s = seen();
  check('1o: staff who cannot assign work do not get that line', s.ids.indexOf('feed-no-owner') < 0);

  console.log('2 — Egyptian items only with the Egyptian Treasury switch (or super admin)');
  var EG = require(path.join(root, 'src/lib/egypt-access.js'));
  check('2a: super admin yes; Treasury ON yes; nothing / Sales / Checks / View Financial Reports alone no',
    EG.egyptAccess(true, {}) === true && EG.egyptAccess(false, { Treasury: true }) === true && EG.egyptAccess(false, {}) === false
    && EG.egyptAccess(false, { Sales: true, Checks: true, 'View Financial Reports': true }) === false && EG.egyptAccess(false, null) === false);
  check('2b: the feed’s Egypt invoices group: View Financial Reports alone no longer opens it; Treasury does', WF.feedAccess(false, { 'View Financial Reports': true }, 'team').canInvoices === false && WF.feedAccess(false, { Treasury: true }, 'team').canInvoices === true);
  // real feed: I OWN invoice_bank but have no Treasury switch → nothing Egyptian
  freshHooks(); srv.calls = []; srv.bills = []; srv.packages = [];
  srv.assignments = { ok: true, tasks: { invoice_bank: { primary: 'u-me', backup: null }, bill_validate: { primary: 'u-me', backup: null } }, names: {} };
  var INV = [{ id: 'i1', order_number: 'EG-1', customer_name: 'Cairo Co', total_pending_bank: 100 }];
  props = { userProfile: { id: 'u-me', role: 'team' }, modulePerms: Object.assign({ 'View Financial Reports': true }, BOTH), isSuperAdmin: false, invoices: INV, invoicesStatus: { ok: true, n: 1 } };
  await flush(); s = seen();
  check('2c: owner of the Egypt task WITHOUT the Treasury switch → no Egypt invoice on the feed', s.groups.indexOf('invoice_bank') < 0 && s.text.join(' ').indexOf('EG-1') < 0, s.groups);
  freshHooks(); srv.calls = [];
  props = { userProfile: { id: 'u-me', role: 'team' }, modulePerms: Object.assign({ Treasury: true }, BOTH), isSuperAdmin: false, invoices: INV, invoicesStatus: { ok: true, n: 1 } };
  await flush(); s = seen();
  check('2d: owner WITH the Treasury switch → the Egypt invoice group is there', s.groups.indexOf('invoice_bank') >= 0, s.groups);
  freshHooks(); srv.calls = [];
  srv.assignments = { ok: true, tasks: { bill_validate: { primary: 'u-me', backup: null } }, names: {} };
  await flush(); s = seen();
  check('2e: Treasury switch but NOT the owner → still not on my feed (both rules hold)', s.groups.indexOf('invoice_bank') < 0, s.groups);

  var TASKS = require(path.join(root, 'src/lib/work-feed-tasks.js'));
  check('2f: the Egypt task needs the Treasury switch only', JSON.stringify(TASKS.taskOf('invoice_bank').needs) === JSON.stringify([['Treasury']]));
  var team = src('src/lib/team-work-feed-server.js');
  check('2g: the server’s team feed uses the same Egypt rule (import + use)', /import \{ egyptAccess \} from '\.\/egypt-access';/.test(team) && /source === 'invoices'[\s\S]{0,80}egyptAccess\(ctx\.isSuperAdmin === true, ctx\.mp\)/.test(team) && team.indexOf("'View Financial Reports'") < 0);
  var widget = src('src/components/PendingBankConfirmationsWidget.jsx');
  check('2h: the Home "awaiting bank confirmation" card: Treasury switch only (import + use)', /import \{ egyptAccess \} from '\.\.\/lib\/egypt-access';/.test(widget) && /var canView = egyptAccess\(isSuperAdmin === true, modulePerms\);/.test(widget));
  var greeter = src('src/components/AIGreeter.jsx');
  var gate = greeter.slice(greeter.indexOf('var canSeeFinancials = isSuperAdmin'), greeter.indexOf('var canSeeSales'));
  check('2i: the Home greeting’s Egypt figures (overdue invoices, checks, treasury net): Treasury switch only', gate.indexOf("modulePerms['Treasury'] === true") > 0 && gate.indexOf('View Financial Reports') < 0, gate);

  var page = src('src/app/page.jsx');
  check('2j: page.jsx imports the Egypt rule and builds seeEgypt / seeEgyptDash once', /import \{ egyptAccess, egyptLoadGate \} from '\.\.\/lib\/egypt-access';/.test(page) && /const seeEgypt = egyptAccess\(isSuperAdmin, modulePerms\);/.test(page) && /const seeEgyptDash = seeFullDashboard && seeEgypt;/.test(page));
  var uses = page.split('seeFullDashboard').length - 1;
  check('2k: no Home block is opened by the full-dashboard grant alone any more (it is read once, and only inside seeEgyptDash)', uses === 2, uses);
  check('2l: the top strip (MTD cash · A/R · OVERDUE · CHECKS PEND) is closed without the Egypt switch', /\{tab === 'dashboard' && seeEgyptDash && \(\s*<div[^>]*data-egypt-strip="1"/.test(page));
  var strip = page.slice(page.indexOf('data-egypt-strip="1"'), page.indexOf('{/* Global Search Modal */}'));
  check('2m: … and the A/R and OVERDUE figures are inside that strip (the only A/R figure on the page frame)', strip.indexOf('>A/R<') > 0 && strip.indexOf('>OVERDUE<') > 0 && page.split('>A/R<').length === 2);
  var bell = page.slice(page.indexOf('Dashboard alerts bell'), page.indexOf('User identity block'));
  check('2n: the alert bell counts overdue Egypt invoices and Egypt checks only with the Egypt switch', /const overdueCount = seeEgypt \? invoices\.filter/.test(bell) && /const overdueChecks = seeEgypt \? pendingChecks\.filter/.test(bell) && /const dueTomorrowChecks = seeEgypt \? pendingChecks\.filter/.test(bell));
  check('2o: the header Treasury box: seeEgyptDash on Home, seeEgypt elsewhere', page.indexOf("{(tab === 'dashboard' ? seeEgyptDash : seeEgypt) && (") > 0);
  check('2p: the Home greeting lines and check reminders follow the Egypt switch (an admin role or Sales / Checks alone no longer shows them)', /const hasTreasury = seeEgypt;/.test(page) && /const hasSales = seeEgypt;/.test(page) && /const hasChecks = seeEgypt;/.test(page) && /const hasTreasuryAccess = seeEgypt;/.test(page));
  check('2q: New Home: the money tiles and the invoice answer cards follow the Egypt switch', /var nhMoney = null;\s*if \(seeEgyptDash\) \{/.test(page) && /var nhCardInvoices = seeEgypt && visibleTabs\.some/.test(page));
  var old = page.slice(page.indexOf('id="old-home-wrap"'));
  check('2r: every Egypt money block further down the old Home is behind seeEgyptDash (8 blocks + pending checks + exec summary)', (old.split('{seeEgyptDash && (').length - 1) >= 8 && /pendingChecks\.length > 0 && seeEgyptDash && \(/.test(old) && /canViewFullDashboard=\{seeEgyptDash\}/.test(old));

  console.log('3 — Managerial accounting insight (new permission, U.S. side)');
  var AA = require(path.join(root, 'src/lib/accounting-access.js'));
  check('3a: the key, and who has it: super admin always; staff only with the switch ON; other invoice switches do not give it',
    AA.MANAGERIAL_INSIGHT === 'accounting.managerial_insight' && AA.canSeeInsight(true, {}) === true && AA.canSeeInsight(false, { 'accounting.managerial_insight': true }) === true
    && AA.canSeeInsight(false, { 'accounting.view_invoicing': true, 'accounting.view_totals': true, 'pnl.view_margin': true }) === false && AA.canSeeInsight(false, null) === false);
  var payload = { invoices: { still_open_from_period: 1234.5 }, drills: { open_invoices: [{ ref: 'INV-1', open: 1234.5 }], billed: [{ id: 1 }] }, bills: { still_open_from_period: 77 }, books_open_only: true };
  var masked = AA.maskBooksInsight(payload, false);
  check('3b: Books without the switch: the Still open total and its rows are not sent; bills owed are untouched; the answer says why', masked.invoices.still_open_from_period === null && masked.drills.open_invoices.length === 0 && masked.drills.billed.length === 1 && masked.bills.still_open_from_period === 77 && masked.insight_restricted === true, masked);
  check('3c: … the original figures are not changed in place, and with the switch nothing is touched', payload.invoices.still_open_from_period === 1234.5 && payload.drills.open_invoices.length === 1 && AA.maskBooksInsight(payload, true) === payload);
  var route = src('src/app/api/accounting/bills/route.js');
  check('3d: the Books request (view: books) applies it on the server from the signed-in person’s own switches (import + use)', route.indexOf("maskStatsInsight, maskCashflowInsight, maskForecastInsight, MANAGERIAL_INSIGHT } from '../../../../lib/accounting-access'") > 0 && route.indexOf('psPayload = maskStatsInsight(psPayload, userHasPermission(rsPs.ctx, MANAGERIAL_INSIGHT) === true);') > 0 && route.indexOf("if (body.view === 'books') { psPayload = maskBooksInsight(") < 0);
  var SP = src('src/lib/server-permissions.js');
  check('3e: only the super admin can switch it on (never from a role)', SP.indexOf("SENSITIVE_PERMS['accounting.managerial_insight'] = 1;") > 0);
  check('3f: the switch is on both permission screens', src('src/components/SettingsTab.jsx').indexOf("key: 'accounting.managerial_insight'") > 0 && src('src/components/BankingAccessPanel.jsx').indexOf("key: 'accounting.managerial_insight'") > 0);
  var books = src('src/components/BooksHomeTab.jsx');
  check('3g: Books: the Still open card is Restricted and does not open without it (import + use)', /import \{ acctAccess, canSeeInsight \} from '\.\.\/lib\/accounting-access';/.test(books) && books.indexOf("value={gv(V.inv && seeInsight, '$' + fmt(ps.invoices.still_open_from_period))}") > 0 && books.indexOf('onClick={go(V.inv && seeInsight, function () {') > 0);

  // the REAL All Invoices screen with a fake database
  var ROWS = { accounting_invoices: [
    { id: 'a1', invoice_number: 'US-1', invoice_date: '2026-07-01', total_amount: 1000, currency: 'USD', approval_status: 'approved', wave_invoice_id: 'w', accounting_customer_id: 'c1' },
    { id: 'a2', invoice_number: 'US-2', invoice_date: '2026-07-02', total_amount: 500, currency: 'USD', approval_status: 'approved', wave_invoice_id: 'w', accounting_customer_id: 'c1' }],
    accounting_customers: [{ id: 'c1', company_name: 'Houston Co' }],
    accounting_invoice_payments: [{ accounting_invoice_id: 'a1', amount: 400, payment_date: '2026-07-05' }] };
  stub(path.join(root, 'src/lib/fetch-all-rows.js'), { fetchAllRows: function (t) { return Promise.resolve({ data: ROWS[t] || [] }); } });
  stub(path.join(root, 'src/lib/supabase.js'), { supabase: {} });
  stub(path.join(root, 'src/lib/bank-visibility-client.js'), { bankSessionHeaders: function () { return Promise.resolve({}); } });
  stub(path.join(root, 'src/components/InvoicePeek.jsx'), { __esModule: true, default: function () { return null; } });
  stub(path.join(root, 'src/lib/business-of.js'), { businessOfInvoice: function () { return 'US'; } });
  var BB = require(path.join(root, 'src/components/BusinessBooksTab.jsx')).default;
  Comp = BB;
  var P3 = { 'accounting.wavehub.access': true, 'accounting.view_invoicing': true };
  freshHooks(); props = { userProfile: { id: 'u-me', role: 'team' }, isSuperAdmin: false, modulePerms: P3 };
  await flush(); s = seen();
  check('3h: All Invoices WITHOUT the switch: Invoiced, Paid in period and Still open all say Restricted', s.totals.invoiced === 'Restricted' && s.totals.paid === 'Restricted' && s.totals.open === 'Restricted', s.totals);
  check('3i: … none of the three totals is anywhere on the screen, and the invoice rows are still listed', s.text.join('|').indexOf('1,500.00') < 0 && s.text.join('|').indexOf('1,100.00') < 0 && s.text.join(' ').indexOf('US-1') >= 0 && s.text.join(' ').indexOf('US-2') >= 0);
  freshHooks(); props = { userProfile: { id: 'u-me', role: 'team' }, isSuperAdmin: false, modulePerms: Object.assign({ 'accounting.managerial_insight': true }, P3) };
  await flush(); s = seen();
  check('3j: WITH the switch the three totals are back and exactly as before (1,500.00 invoiced · 400.00 paid in period · 1,100.00 still open)', s.totals.invoiced === '1,500.00' && s.totals.paid === '400.00' && s.totals.open === '1,100.00', s.totals);
  freshHooks(); props = { userProfile: { id: 'u-boss', role: 'super_admin' }, isSuperAdmin: true, modulePerms: {} };
  await flush(); s = seen();
  check('3k: the super admin always sees them', s.totals.invoiced === '1,500.00' && s.totals.open === '1,100.00', s.totals);

  console.log('4 — Egypt money is not even loaded for people with no Egypt accounting switch (Max 9 Dec: "security gaps")');
  var TEAM = { CRM: true, Import: true, Inventory: true, 'Open Accounts': true, Quotes: true, Warehouse: true }; // what most of the team holds on live
  check('4a: money lists (treasury, checks, debts, Egypt bank): super admin yes; Treasury / Sales / Debts / Egypt Bank / Reports / Customers yes; the usual team switches no; nothing no',
    EG.egyptMoneyData(true, {}) === true && ['Treasury', 'Sales', 'Debts', 'Egypt Bank', 'Reports', 'Customers'].every(function (k) { var m = {}; m[k] = true; return EG.egyptMoneyData(false, m) === true; })
    && EG.egyptMoneyData(false, TEAM) === false && EG.egyptMoneyData(false, {}) === false && EG.egyptMoneyData(false, null) === false && EG.egyptMoneyData(false, { Treasury: false }) === false);
  check('4b: invoices: the same people plus the screens that list invoices (CRM, Warehouse, Import); Quotes alone / nothing no',
    EG.egyptInvoiceData(false, TEAM) === true && EG.egyptInvoiceData(false, { CRM: true }) === true && EG.egyptInvoiceData(false, { Treasury: true }) === true
    && EG.egyptInvoiceData(false, { Quotes: true }) === false && EG.egyptInvoiceData(false, {}) === false && EG.egyptInvoiceData(true, null) === true);
  var gU = EG.egyptLoadGate('super_admin', { Treasury: true }, false), gS = EG.egyptLoadGate('super_admin', {}, true), gT = EG.egyptLoadGate('team', TEAM, true), gA = EG.egyptLoadGate('admin', {}, true), gQ = EG.egyptLoadGate('team', { Quotes: true }, true);
  check('4c: one load: person not readable = nothing new loaded (and marked unknown); super admin all; usual team = invoices only; the admin ROLE alone gives nothing; Quotes only = nothing',
    gU.known === false && gU.money === false && gU.inv === false && gS.known && gS.money && gS.inv && gT.known && gT.money === false && gT.inv === true
    && gA.known && gA.money === false && gA.inv === false && gQ.money === false && gQ.inv === false, [gU, gS, gT, gA, gQ]);
  var iGate = page.indexOf('let egGate = egyptLoadGate(null, null, false);'), iAll = page.indexOf('const [inv, tres, chk, dbt, cust, wh, items, rules, stock] = await Promise.all([');
  check('4d: the page reads WHO is signed in before it asks for any list (own row, then own switches)', iGate > 0 && iAll > iGate
    && page.indexOf("supabase.from('users').select('id, email, role')") > iGate && page.indexOf("supabase.from('users').select('id, email, role')") < iAll
    && page.indexOf("egGate = egyptLoadGate(me0.role, m0, true)") > iGate && page.indexOf("egGate = egyptLoadGate(me0.role, m0, true)") < iAll);
  check('4e: treasury, checks and debts are asked for only when allowed', page.indexOf("!egGate.money ? none() : safe(fetchAll('treasury', 'transaction_date'))") > 0
    && page.indexOf("!egGate.money ? none() : safe(fetchAll('checks', 'check_date', true))") > 0 && page.indexOf("!egGate.money ? none() : safe(fetchAll('debts', 'total_debt'))") > 0
    && !/\n\s*safe\(fetchAll\('(treasury|checks|debts)'/.test(page));
  check('4f: invoices and invoice lines are asked for only when allowed', page.indexOf("!egGate.inv ? none() : safe(fetchAllStrict('invoices', 'invoice_date')") > 0
    && page.indexOf("!egGate.inv ? none() : safe(fetchAll('invoice_items', 'created_at', true))") > 0 && !/\n\s*safe\(fetchAll(Strict)?\('(invoices|invoice_items)'/.test(page));
  var iBank = page.indexOf("supabase.from('egypt_bank_transactions').select('*')");
  check('4g: Egypt bank lines and accounts are asked for only when allowed, and emptied when not', iBank > 0 && page.lastIndexOf('if (egGate.money) {', iBank) > 0 && iBank - page.lastIndexOf('if (egGate.money) {', iBank) < 200
    && page.indexOf('} else if (egGate.known) { setEgyptBankTxns([]); setEgyptBankAccounts([]); }') > iBank && page.split("from('egypt_bank_transactions').select('*')").length === 2);
  check('4h: when the person cannot be read nothing is wiped (the last good lists stay)', page.indexOf('if (egGate.known) { setTreasury(tres); setChecks(chk); setDebts(dbt); }') > 0
    && page.indexOf('if (egGate.known) { setInvoiceItems(items); }') > 0 && !/\n\s*setTreasury\(tres\);/.test(page) && page.indexOf('if (egGate.known && !egGate.inv) invLoadOk = true;') > 0);
  check('4i: a switch turned OFF later drops the lists from the browser; turned ON loads them (no sign-out needed)',
    page.indexOf('if (!now.money && g.money) { setTreasury([]); setChecks([]); setDebts([]); setEgyptBankTxns([]); setEgyptBankAccounts([]); }') > 0
    && page.indexOf('if (!now.inv && g.inv) { setInvoices([]); setInvoiceItems([]); }') > 0
    && page.indexOf('if ((now.money && !g.money) || (now.inv && !g.inv)) { if (loadAllDataRef.current) loadAllDataRef.current(); }') > 0 && page.indexOf('loadAllDataRef.current = loadAllData;') > 0);
  check('4j: Home: the Egypt bank block needs the Egyptian Treasury rule as well as its own switch', page.indexOf("{egyptBankTxns.length > 0 && seeEgypt && (isSuperAdmin || modulePerms['Egypt Bank']) && (() => {") > 0
    && page.indexOf("{egyptBankTxns.length > 0 && (isSuperAdmin || modulePerms['Egypt Bank']) && (() => {") < 0);
  check('4k: the assistant (on Home and floating) and the personal Home blocks get NO Egypt rows without the rule',
    page.split('invoices={seeEgypt ? invoices : NO_EGYPT_ROWS} treasury={seeEgypt ? treasury : NO_EGYPT_ROWS}').length === 3
    && page.split('checks={seeEgypt ? pendingChecks : NO_EGYPT_ROWS}').length === 3
    && page.split('invoices={seeEgypt ? invoices : NO_EGYPT_ROWS} customers={customers} navigate={navigate}').length === 3
    && page.indexOf('invoices={invoices} treasury={treasury}') < 0 && page.indexOf('checks={pendingChecks}') < 0 && /\nconst NO_EGYPT_ROWS = \[\];/.test(page.replace(/\r/g, '')));

  console.log('5 — the server refuses too (assistant, reports and watch routes), not only the screen');
  check('5a: server rule: super admin yes; Treasury ON yes; Sales / Checks / Debts alone no; unreadable switches no; an explicit deny no; nobody no',
    EG.egyptAllowedCtx({ isSuperAdmin: true }) === true && EG.egyptAllowedCtx({ mp: { Treasury: true } }) === true && EG.egyptAllowedCtx({ mp: { Sales: true, Checks: true, Debts: true } }) === false
    && EG.egyptAllowedCtx({ mp: { Treasury: true }, readError: 'x' }) === false && EG.egyptAllowedCtx({ mp: { Treasury: true }, deny: { Treasury: true } }) === false && EG.egyptAllowedCtx(null) === false);
  var rep5 = src('src/app/api/ai/reports/route.js'), watch5 = src('src/app/api/nadia/watch/route.js'), guard5 = src('src/lib/assistant-guard.js');
  check('5b: assistant report tools on Egypt invoices / payments / statements / checks are refused without the rule', rep5.indexOf('var EGYPT_TOOLS = { list_invoices: 1, list_payments: 1, customer_statement: 1, list_checks: 1 };') > 0
    && rep5.indexOf("if (!egyptAllowedCtx(egyptCtx)) { return { permission_denied: true, needed: 'Treasury', message: EGYPT_REFUSED }; }") > 0);
  check('5c: the assistant watch sends no Egypt invoices or checks without the rule (fails closed)', watch5.indexOf('var egyptOk = false;') > 0 && watch5.indexOf('if (moneyOk && egyptOk) try {') > 0
    && watch5.indexOf('if (!egyptOk) { ctx.invoices = []; ctx.checks = []; }') > 0);
  check('5d: what the assistant may read: Sales, Checks and Debts each ALSO need the Treasury switch; flagging an invoice too', guard5.indexOf("sales: canSeeMoneyModule(ctx, ['Treasury']) && canSeeMoneyModule(ctx, ['Sales']),") > 0
    && guard5.indexOf("checks: canSeeMoneyModule(ctx, ['Treasury']) && canSeeMoneyModule(ctx, ['Checks', 'Treasury']),") > 0 && guard5.indexOf("debts: canSeeMoneyModule(ctx, ['Treasury']) && canSeeMoneyModule(ctx, ['Debts']),") > 0
    && guard5.indexOf("if (!canSeeMoneyModule(ctx, ['Treasury'])) { return { ok: false, status: 403") > 0);

  console.log('6 — the same invoice totals are restricted in EVERY place (Max 9 Dec, on the Stats screen: "Same places, same things")');
  var statsP = { invoices: { invoiced: 2290934.22, count: 106, collected: 2108737.73, collected_count: 240, collected_on_period: 9, collected_on_period_count: 1, still_open_from_period: 705369.79 },
    bills: { billed: 1215223.58, count: 308, paid: 5, paid_count: 1, still_open_from_period: 496494.86 },
    months: [{ month: '2026-06', invoiced: 400876.98, invoiced_count: 17, collected: 303477.4, collected_count: 9, billed: 384040.35, billed_count: 73, bills_paid: 10, net: 293477.4, net_cash: 293477.4 }],
    spending: { categories: [{ key: 'rent', total: 5 }], total_out: 5, real_spending: 5, rows: [{ id: 1 }], deductible_spending: 5, in_categories: [{ key: 'sales', total: 9 }], in_transfers: { total: 1 }, in_uncategorized: { total: 2 }, total_in: 12, real_income: 11, in_rows: [{ id: 2 }], taxable_income: 9, not_pnl_in: { total: 0 } },
    drills: { invoiced: [{ ref: 'A' }], collected: [{ ref: 'A' }], collected_on_period: [{ ref: 'A' }], open_invoices: [{ ref: 'A' }], billed: [{ ref: 'B' }], bills_paid: [{ ref: 'B' }], open_bills: [{ ref: 'B' }] } };
  var sm = AA.maskStatsInsight(statsP, false), smJson = JSON.stringify(sm);
  check('6a: Stats without the switch: Invoiced, Collected and Still open (figures, counts and rows) are not sent at all', Object.keys(sm.invoices).length === 7 && Object.keys(sm.invoices).every(function (k) { return sm.invoices[k] === null; })
    && sm.drills.invoiced.length === 0 && sm.drills.collected.length === 0 && sm.drills.collected_on_period.length === 0 && sm.drills.open_invoices.length === 0 && sm.insight_restricted === true, sm.invoices);
  check('6b: … month by month: Invoiced, Collected and Net cash are withheld; bills entered and bills paid stay', sm.months[0].invoiced === null && sm.months[0].invoiced_count === null && sm.months[0].collected === null && sm.months[0].net === null && sm.months[0].net_cash === null
    && sm.months[0].billed === 384040.35 && sm.months[0].bills_paid === 10 && sm.months[0].month === '2026-06', sm.months[0]);
  check('6c: … the income side of the Income Statement is withheld (money in by category, real income, taxable income, deposit rows); spending stays', !('in_categories' in sm.spending) && !('real_income' in sm.spending) && !('taxable_income' in sm.spending) && !('total_in' in sm.spending)
    && sm.spending.in_rows.length === 0 && sm.spending.income_restricted === true && sm.spending.categories.length === 1 && sm.spending.total_out === 5 && sm.spending.rows.length === 1 && sm.spending.deductible_spending === 5, sm.spending);
  check('6d: … none of the invoice or income figures is anywhere in the answer; bills owed are untouched', ['2290934.22', '2108737.73', '705369.79', '400876.98', '303477.4', '293477.4'].every(function (n) { return smJson.indexOf(n) < 0; })
    && sm.bills.billed === 1215223.58 && sm.bills.still_open_from_period === 496494.86 && sm.drills.billed.length === 1 && sm.drills.open_bills.length === 1);
  check('6e: … the original is not changed in place; with the switch nothing is touched; the small Books answer is masked the same way', statsP.invoices.invoiced === 2290934.22 && statsP.months[0].collected === 303477.4 && statsP.spending.real_income === 11 && AA.maskStatsInsight(statsP, true) === statsP
    && AA.maskStatsInsight({ invoices: { still_open_from_period: 5 }, drills: { open_invoices: [{ ref: 'A' }] }, books_open_only: true }, false).invoices.still_open_from_period === null);
  var stats6 = src('src/components/PeriodStatsTab.jsx');
  check('6f: the Stats screen: the three invoice boxes are locked by the insight rule and say what is needed; the accountant pack refuses; the income note shows',
    stats6.split('<Card locked={!invOk} why={invWhy}').length === 4 && stats6.indexOf('<Card locked={!dV.inv}') < 0
    && stats6.indexOf('var noInsight = !canSeeInsight(isSuperAdmin === true, modulePerms) || !!(data && data.insight_restricted === true);') > 0
    && stats6.indexOf("var invWhy = dV.inv ? INSIGHT_WORDS : 'needs P3 · Invoicing & Collections';") > 0
    && stats6.indexOf("if (data && data.insight_restricted) { toast.error('The accountant pack needs the \"Managerial accounting insight\" permission") > 0
    && stats6.indexOf('data-testid="stats-income-restricted"') > 0);
  check('6g: the Stats screen text can be read on its white panel ("you can\'t see the font there"): the panel and its yellow note carry hub-light, the title has its own dark colour',
    stats6.indexOf('<div className="hub-light rounded-xl p-3" data-testid="period-stats-panel" style={{ background: \'#ffffff\', color: \'#0f172a\'') > 0
    && stats6.indexOf('className="hub-light mb-3 border-l-4 border-amber-600 bg-amber-50 p-2 text-xs" style={{ color: \'#451a03\' }}') > 0
    && stats6.indexOf('<div className="text-sm font-extrabold" style={{ color: \'#0f172a\' }}>📉 Stats — invoices & bills</div>') > 0 && stats6.indexOf('text-sm font-extrabold text-slate-900">📉 Stats') < 0);
  check('6h: Books: Invoiced, Paid on these and Collected follow the same rule as Still open (figure, count and click)', books.split('gv(VI, ').length === 4 && books.split('go(VI, ').length === 4 && books.indexOf('gv(V.inv, ') < 0 && books.indexOf('go(V.inv, ') < 0
    && books.indexOf('var VI = !!V.inv && seeInsight;') > 0 && books.split('sub={insSub(').length === 4);

  console.log('7 — … and on every other U.S. screen that shows them (Dashboard, Customers overview, Open Balances, Forecast, Books, Sales Report, AR History, Ledger)');
  var cfP = { sales_in: 900.5, sales_in_count: 3, summary: { came_in: 1000 }, ahead: { expected_in: 4321.25, expected_in_count: 4, due_out: 50, projected_net: 4271.25 }, expected_in: [{ ref: 'A', open: 4321.25 }],
    drills: { sales_in: { count: 3, sum: 900.5, rows: [{ ref: 'A' }] }, expected_in: { count: 4, sum: 4321.25, rows: [{ ref: 'A' }] }, bills_due: { count: 1, sum: 50, rows: [{ ref: 'B' }] }, came_in: { masked: true, count: null, sum: null, rows: [] } } };
  var cfM = AA.maskCashflowInsight(cfP, false);
  check('7a: Books cash flow without the switch: the SALES collected, EXPECTED IN and the projected net are not sent; the invoice rows and bills due stay', cfM.sales_in === null && cfM.ahead.expected_in === null && cfM.ahead.projected_net === null && cfM.ahead.due_out === 50
    && cfM.drills.sales_in.sum === null && cfM.drills.sales_in.rows.length === 1 && cfM.drills.expected_in.sum === null && cfM.drills.expected_in.rows.length === 1 && cfM.drills.bills_due.sum === 50 && cfM.drills.came_in.masked === true
    && cfM.insight_restricted === true && cfP.sales_in === 900.5 && cfP.ahead.expected_in === 4321.25 && AA.maskCashflowInsight(cfP, true) === cfP, cfM);
  var fcP = { buckets: { 'D0-30': { ar: 700.75, ar_count: 2, ap: 30, ap_count: 1, net: 670.75, running: 670.75 }, 'L1-30': { ar: 55.5, ar_count: 1, ap: 0, ap_count: 0, net: 55.5, running: 726.25 } }, rows: [{ kind: 'in', amount: 700.75 }], excluded_old: { count: 2, sum: 99.99 } };
  var fcM = AA.maskForecastInsight(fcP, false);
  check('7b: Forecast without the switch: coming in per window, the net / running position and the left-out older total are not sent; bills due, counts and rows stay', fcM.buckets['D0-30'].ar === null && fcM.buckets['L1-30'].ar === null && fcM.buckets['D0-30'].net === null && fcM.buckets['L1-30'].running === null
    && fcM.buckets['D0-30'].ap === 30 && fcM.buckets['D0-30'].ar_count === 2 && fcM.rows.length === 1 && fcM.excluded_old.sum === null && fcM.excluded_old.count === 2 && fcM.insight_restricted === true
    && fcP.buckets['D0-30'].ar === 700.75 && AA.maskForecastInsight(fcP, true) === fcP, fcM);
  var CO = require(path.join(root, 'src/lib/customers-overview.js'));
  var ovP = { currency: 'USD', rows: [{ customer_id: 'c1', name: 'Houston Co', invoice_count: 2, open_count: 1, limited_count: 0, invoiced: 1500.25, paid_on_those: 400.5, paid_in_wave_undated: 0, received: 400.5, received_on_older: 0, received_on_other: 0, owed: 1099.75, overdue: 300.25, overdue_count: 1,
    invoices: [{ id: 'a1', number: 'US-1', date: '2026-07-01', total: 1000, paid: 400.5, balance: 599.5, status: 'partial' }] }],
    totals: { customers: 1, invoice_count: 2, invoiced: 1500.25, paid_on_those: 400.5, received: 400.5, owed: 1099.75, overdue: 300.25 }, other_currencies: [{ currency: 'EGP', count: 1, invoiced: 77.7 }], totals_masked: false };
  var ovM = CO.maskOverviewInsight(ovP, false);
  check('7c: Customers overview without the switch: no grand total, no per-customer invoiced / paid / received / owed / overdue, no other-currency total; the customers and their invoices stay',
    ovM.totals === null && ovM.totals_masked === true && ovM.other_currencies.length === 0 && ovM.other_currencies_exist === true && ovM.insight_restricted === true && ovM.rows.length === 1
    && ['invoiced', 'paid_on_those', 'received', 'owed', 'overdue'].every(function (k) { return ovM.rows[0][k] === null; }) && ovM.rows[0].name === 'Houston Co' && ovM.rows[0].invoice_count === 2 && ovM.rows[0].invoices.length === 1
    && ovP.rows[0].invoiced === 1500.25 && ovP.totals.owed === 1099.75 && CO.maskOverviewInsight(ovP, true) === ovP, ovM.rows[0]);
  var ReactDS = require('react-dom/server'), ReactReal = require('react');
  var COV = require(path.join(root, 'src/components/CustomersOverviewTab.jsx')).CustomersOverviewView;
  var htmlOff = ReactDS.renderToStaticMarkup(ReactReal.createElement(COV, { report: ovM, open: null, onOpen: function () {}, search: '', onlyOwing: true, onOpenInvoice: function () {} }));
  var htmlOn = ReactDS.renderToStaticMarkup(ReactReal.createElement(COV, { report: ovP, open: null, onOpen: function () {}, search: '', onlyOwing: false, onOpenInvoice: function () {} }));
  check('7d: the REAL Customers overview table without the switch: every money cell says Restricted, no figure is on the screen, the customer is still listed (even under "only customers who still owe"), and the note says why',
    htmlOff.indexOf('Houston Co') > 0 && htmlOff.split('Restricted').length >= 6 && ['1,500.25', '400.50', '1,099.75', '300.25', '77.70'].every(function (n) { return htmlOff.indexOf(n) < 0; })
    && htmlOff.indexOf('data-testid="overview-insight-note"') > 0 && htmlOff.indexOf('$0.00') < 0 && htmlOff.indexOf('not shown') < 0, htmlOff.slice(0, 400));
  check('7e: … and with the switch it is exactly as before (1,500.25 invoiced · 1,099.75 owed · the grand total row)', htmlOn.indexOf('$1,500.25') > 0 && htmlOn.indexOf('$1,099.75') > 0 && htmlOn.indexOf('All 1 customers') > 0 && htmlOn.indexOf('overview-insight-note') < 0 && htmlOn.indexOf('Restricted') < 0);
  check('7f: the server applies all of it from the signed-in person’s own switch: Books cash flow, Forecast, Customers overview, Open Balances, late-reminder total, Sales Report',
    route.indexOf('var visIns = await assertPermission(db, userId, MANAGERIAL_INSIGHT, req);') > 0 && route.indexOf('vis.insight = !!(visIns && visIns.ok === true);') > 0
    && route.indexOf('cfPayload = maskCashflowInsight(cfPayload, vis.insight === true);') > 0 && route.indexOf('fcPayload = maskForecastInsight(fcPayload, vis.insight === true);') > 0
    && src('src/app/api/accounting/customers-overview/route.js').indexOf("var ins = await assertPermission(db, userId, 'accounting.managerial_insight', req);") > 0 && src('src/app/api/accounting/customers-overview/route.js').indexOf('report = maskOverviewInsight(report, !!(ins && ins.ok === true));') > 0
    && src('src/app/api/reconcile/nexttrade/route.js').indexOf("var prIns = await assertPermission(db, userId, 'accounting.managerial_insight', req);") > 0 && src('src/app/api/reconcile/nexttrade/route.js').indexOf('obInsight = !!(prIns && prIns.ok === true);') > 0
    && src('src/app/api/reconcile/nexttrade/route.js').indexOf('total_open: obInsight ? Math.round(totOpen * 100) / 100 : null') > 0 && src('src/app/api/reconcile/nexttrade/route.js').indexOf('overdue_open: obInsight ? Math.round(totOd * 100) / 100 : null') > 0
    && src('src/app/api/accounting/reminders/route.js').indexOf("var remIns = await assertPermission(db, userId, 'accounting.managerial_insight', req);") > 0 && src('src/app/api/accounting/reminders/route.js').indexOf('total_open: (remIns && remIns.ok === true) ? r2(late.reduce(') > 0
    && src('src/app/api/accounting/sales-report/route.js').indexOf("var permIns = await assertPermission(db, userId, 'accounting.managerial_insight', req);") > 0 && src('src/app/api/accounting/sales-report/route.js').indexOf('if (!permIns || permIns.ok !== true) {') > 0 && src('src/app/api/accounting/sales-report/route.js').indexOf('insight_restricted: true }, { status: 403 });') > 0);
  var dash7 = src('src/components/AccountingDashboard.jsx');
  check('7g: Accounting Dashboard: Open AR, Paid in period, Overdue, the Due windows, other-currency Open AR, the Σ line, money received today and customer balances all follow the rule; the screen says why',
    dash7.indexOf("function tmoney(n) { return seeTotals && seeInsight ? (csym() + fmt(n)) : 'Restricted'; }") > 0 && dash7.indexOf("function tdue(n) { return seeUpcoming && seeInsight ? (csym() + fmt(n)) : 'Restricted'; }") > 0
    && dash7.indexOf("function tover(n) { return seeOverdue && seeInsight ? (csym() + fmt(n)) : 'Restricted'; }") > 0 && dash7.indexOf("big={seeTotals && seeInsight ? (n.cur + ' ' + fmt(n.open)) : 'Restricted'}") > 0
    && dash7.indexOf('data-testid="dash-drill-restricted"') > 0 && dash7.indexOf("sub={(seeInsight ? money(d.paidTodayTotal) : 'Restricted') + (") > 0 && dash7.indexOf('data-testid="dash-cust-restricted"') > 0 && dash7.indexOf('data-testid="dash-insight-note"') > 0
    && dash7.indexOf('var seeInsight = canSeeInsight(isSuperAdmin === true, modulePerms);') > 0);
  var ob7 = src('src/components/OpenBalancesTab.jsx'), cf7 = src('src/components/CashForecastTab.jsx'), sr7 = src('src/components/SalesReportTab.jsx'), ah7 = src('src/components/AccountingCustomerHistory.jsx'), cl7 = src('src/components/CustomerLedger.jsx');
  check('7h: Open Balances and the Forecast show Restricted for a withheld total (never a zero)', ob7.indexOf("{tt.total_open == null ? 'Restricted' : Number(tt.total_open).toLocaleString()}") > 0 && ob7.indexOf("{tt.overdue_open == null ? 'Restricted' : Number(tt.overdue_open).toLocaleString()}") > 0
    && ob7.indexOf("{data.insight_restricted ? 'amount restricted' : '$' + hiddenSum.toLocaleString()}") > 0 && cf7.indexOf("{B[b].ar == null ? 'Restricted' : '$' + fmt(B[b].ar)}") > 0
    && cf7.indexOf("{data.insight_restricted && drill && drill.kind !== 'out' ? 'Restricted' : '$' + fmt(Math.abs(drillSum()))}") > 0 && cf7.indexOf("(data.excluded_old.sum == null ? 'amount restricted' : '$' + fmt(data.excluded_old.sum))") > 0);
  check('7i: Books: SALES collected, EXPECTED, LATE, TOTAL OVERDUE, the strip, the running position and the late-reminder total follow the rule', books.indexOf('function insAmt(v) { return (!seeInsight || v === null || v === undefined) ? RESTRICTED : ') > 0
    && books.split('value={insAmt(fc.buckets[').length === 3 && books.indexOf('value={insAmt(cf.ahead.expected_in)}') > 0 && books.indexOf('<Card label="TOTAL OVERDUE" value={insAmt([') > 0 && books.indexOf('>{insAmt(fc.buckets[b].ar)}<div') > 0
    && books.indexOf("value={gv(V.fin && seeInsight && cf.sales_in !== null, ") > 0 && books.indexOf('value={gv(V.fin && seeInsight && cf.ahead.projected_net !== null, ') > 0 && books.indexOf('{V.fin && seeInsight && <tr style=') > 0
    && books.indexOf('{fc.bank_balance && seeInsight && <ProjectedBalanceRow ') > 0 /* v55.83-AJR: the same gate, the row is now its own part */ && books.indexOf("{late.total_open == null ? 'amount restricted' : '$' + fmt(late.total_open) + ' open'}") > 0 && books.indexOf("value={'$' + fmt(fc.buckets[") < 0);
  check('7j: Sales Report: refused by the server, and the screen says Restricted in plain words (never blank)', sr7.indexOf("if (j && j.insight_restricted === true) { setData({ insight_restricted: true, error: j.error }); return; }") > 0 && sr7.indexOf('data-testid="sales-report-restricted"') > 0
    && sr7.indexOf('if (data && data.insight_restricted === true) {') < sr7.indexOf('  var tt = data && data.totals;') && sr7.indexOf('if (data && data.insight_restricted === true) {') > 0);
  check('7k: Customer AR History and Customer Ledger: the summary boxes (invoiced, paid, open / balance due) follow the rule; the invoice lines keep their amounts', ah7.split('val={tot(sum.').length === 5 && ah7.indexOf('<Pill label="Total paid" v={tot(sum.totalPaid)}') > 0 && ah7.indexOf('Open: {tot(st.open)}</div>') > 0
    && ah7.indexOf("function tot(v) { return seeInsight ? money(v, showAmt) : (showAmt ? 'Restricted' : '•••'); }") > 0 && cl7.split('val={tot(summary.').length === 6 && cl7.indexOf('{tot(summary.balance, currency)}</td></tr>}') > 0
    && cl7.indexOf("function tot(v, cur) { return seeInsight ? money(v, cur) : 'Restricted'; }") > 0 && ah7.indexOf('val={money(sum.') < 0 && cl7.indexOf('val={money(summary.') < 0);

  console.log('8 — Max 9 Dec: "the tax pack and the AR aging, the profitability, and the PL revenue, the printed customer statement ... should be also for managerial permissioning"');
  var RV = require(path.join(root, 'src/lib/revenue-visibility.js'));
  var ctxOff = { role: 'employee', isSuperAdmin: false, mp: { 'pnl.view': true, 'pnl.view_margin': true }, deny: {} };
  var ctxOn = { role: 'employee', isSuperAdmin: false, mp: { 'pnl.view': true, 'pnl.view_margin': true, 'accounting.managerial_insight': true }, deny: {} };
  var rsOff = RV.withInsight({ canSee: true, ctx: ctxOff }), rsOnIn = { canSee: true, ctx: ctxOn }, rsSuperIn = { canSee: true, ctx: { role: 'super_admin', isSuperAdmin: true, mp: {}, deny: {} } }, rsErr = { error: 'x', status: 503 };
  check('8a: Profitability / P&L: a person with every P&L switch but NO Managerial accounting insight is treated as "may not see revenue"; with the switch, and the super admin, nothing changes; a failed read stays a refusal',
    rsOff.canSee === false && rsOff.insightOff === true && rsOff.ctx === ctxOff && RV.withInsight(rsOnIn) === rsOnIn && RV.withInsight(rsSuperIn) === rsSuperIn && RV.withInsight(rsErr) === rsErr, rsOff);
  var profAns = { ok: true, can_see_margin: true, totals: { goods_revenue: 5000.5, goods_cost: 3000.25, profit: 2000.25, margin_pct: 40, pounds: 1200 }, rows: [{ product: 'PVC', invoiced: 5000.5, unit_price: 4.17, goods_cost: 3000.25, profit: 2000.25, pounds: 1200 }] };
  var profOut = RV.insightNote(RV.stripRevenue(profAns), rsOff), profTxt = JSON.stringify(profOut);
  check('8b: … and the answer that leaves the server has NO revenue, price, profit or margin in it (costs and pounds stay), and says it needs Managerial accounting insight',
    profTxt.indexOf('5000.5') < 0 && profTxt.indexOf('2000.25') < 0 && profTxt.indexOf('4.17') < 0 && profOut.totals.goods_cost === 3000.25 && profOut.totals.pounds === 1200 && profOut.rows[0].goods_cost === 3000.25
    && profOut.revenue_hidden === true && profOut.can_see_revenue === false && profOut.can_see_margin === false && profOut.insight_restricted === true && /Managerial accounting insight/.test(profOut.revenue_note)
    && RV.insightNote(RV.stripRevenue(profAns), { canSee: false }).insight_restricted === undefined, profOut);
  var pnlR = src('src/app/api/accounting/pnl/route.js'), profR = src('src/app/api/accounting/profitability/route.js');
  check('8c: both routes apply it right after the one permission read, before any answer is built (P&L and Profitability)',
    pnlR.indexOf('rsP = withInsight(rsP);') > pnlR.indexOf('var rsP = await revenueScope(db, userId);') && pnlR.indexOf('rsP = withInsight(rsP);') < pnlR.indexOf('function researcherView(o) {') && pnlR.indexOf('return insightNote(stripRevenue(c), rsP);') > 0
    && profR.indexOf('rs = withInsight(rs);') > profR.indexOf('var rs = await revenueScope(db, userId);') && profR.indexOf('rs = withInsight(rs);') < profR.indexOf('var REV_ONLY = {') && profR.indexOf('NextResponse.json(insightNote(stripRevenue(Object.assign({ ok: true, can_edit:') > 0
    && profR.indexOf('(rs.insightOff === true ? INSIGHT_REVENUE_REFUSAL : REVENUE_REFUSAL)') > 0 && profR.indexOf('insight_restricted: rs.insightOff === true') > 0);
  var cashR = src('src/app/api/accounting/profitability-cash-flow/route.js'), selR = src('src/app/api/accounting/profitability-report-selections/route.js'), navV = src('src/lib/accounting-nav-visibility.js'), accT = src('src/components/AccountingTab.jsx');
  var NEEDS = "'accounting.view_invoicing', 'accounting.managerial_insight'].every(key => userHasPermission(ctx, key))";
  check('8d: Profitability cash flow (and its saved selections) is refused without the switch, and its menu entry and screen follow the same rule', cashR.indexOf(NEEDS) > 0 && selR.indexOf(NEEDS) > 0
    && navV.indexOf("mp['accounting.view_invoicing'] === true && mp['accounting.managerial_insight'] === true))) { return false; }") > 0 && accT.indexOf("mp['accounting.view_invoicing'] === true && mp['accounting.managerial_insight'] === true);") > 0);
  var statsP2 = { invoices: { invoiced: 1 }, paid_comparison: { rows: [1] } };
  check('8e: the paid-in-period comparison Profitability asks for (collected invoice money) is not sent without the switch', route.indexOf("if (psPayload.insight_restricted === true) { delete psPayload.paid_comparison; delete psPayload.internal_expenses_error; psPayload.revenue_restricted = true; }") > route.indexOf('psPayload = maskStatsInsight(psPayload, userHasPermission(rsPs.ctx, MANAGERIAL_INSIGHT) === true);')
    && AA.maskStatsInsight(statsP2, false).insight_restricted === true);
  var pnlT = src('src/components/PnLTab.jsx'), profT = src('src/components/ProfitabilityTab.jsx');
  check('8f: the P&L and Profitability screens say why and never show a withheld revenue as 0.00', pnlT.indexOf('data-testid="pnl-revenue-note"') > 0 && pnlT.indexOf("function rv(x) { return rep.revenue_hidden === true ? '🔒 hidden' : fmt(x); }") > 0
    && pnlT.indexOf('{rv(tt.revenue)}') > 0 && pnlT.indexOf('{rv(p.revenue)}') > 0 && pnlT.indexOf('{rv(b.revenue)}') > 0 && pnlT.indexOf('{fmt(tt.revenue)}') < 0 && pnlT.indexOf("{rep.revenue_hidden === true ? '🔒' : fmt(t0.revenue)}") > 0
    && profT.indexOf("{data.insight_restricted === true ? 'Sales, revenue, profit and margin are restricted — needs Managerial accounting insight.'") > 0);
  var cbL = src('src/lib/clickbooks-us-reports.js'), cbS = src('src/components/ClickBooksUSReports.jsx');
  check('8g: the ClickBooks Profit & Loss (Financial Reports) needs it too — server refusal and the screen', cbL.indexOf("if(!userHasPermission({...ctx,isSuperAdmin:false},'accounting.managerial_insight'))fail('Profit & Loss needs the Managerial accounting insight permission.") > 0
    && cbS.indexOf("perms['pnl.view_revenue']!==false&&perms['accounting.managerial_insight']===true") > 0);
  // CHANGED ON PURPOSE (accounting portal shell, 12 Dec 2026): /tax-pack is now a thin page that mounts the portal in
  // src/components/accounting-portal/, so "the page" here is the page plus the portal shell files (__tests__/helpers/accounting-portal-source.js).
  var tpR = src('src/app/api/accounting/tax-pack/route.js'), tpP = require('./helpers/accounting-portal-source').portalSource(root);
  var identitySource = src('src/lib/tax-pack-identity.js');
  var TPR = require(path.join(root, 'src/lib/tax-pack-reports.js'));
  var apAging = TPR.agingFromDocs('ap', 'hub_bills', [], [], '2026-12-01');
  var agRows = TPR.exportRows('aging', { ar: null, ap: apAging, ar_restricted: true }), agTxt = JSON.stringify(agRows);
  check('8h: Tax pack: the customer (AR) aging is not sent without the switch — the vendor (AP) aging stays; the screen and the export say Restricted (never "not available")',
    tpR.indexOf("ar: who.insight === true ? arAgingFromWave(x.rows, at, 'ar') : null, ap: arAgingFromWave(x.rows, at, 'ap'), ar_restricted: who.insight !== true") > 0
    && tpR.indexOf("ar: who.insight === true ? agingFromDocs('ar', 'hub_invoices', hi.docs, hi.pays, at) : null, ap: agingFromDocs('ap', 'hub_bills', hb.docs, hb.pays, at), ar_restricted: who.insight !== true") > 0
    && tpR.includes("import { taxPackIdentity } from '../../../../lib/tax-pack-identity'")
    && tpR.includes('var who = await taxPackIdentity(req); if (who.error)')
    && identitySource.includes("insight: !ctx.readError && effectiveSwitch(ctx.mp, ctx.deny, 'accounting.managerial_insight') === true")
    && identitySource.includes('privateAll: true, insight: true, companies: companiesAllowed(true)')
    && tpP.indexOf('data-testid="aging-ar-restricted"') > 0 && tpP.indexOf('restricted={res.data.ar_restricted === true}') > 0
    && agTxt.indexOf('Customers (AR) — restricted (needs Managerial accounting insight)') > 0 && agTxt.indexOf('Vendors (AP) — ') > 0 && agTxt.indexOf('Customers (AR) — not available') < 0, agRows.slice(0, 3));
  var led8 = src('src/components/CustomerLedger.jsx');
  check('8i: Customer Ledger: the printed statement, the CSV and the running-balance column carry no balance without the switch (the invoice and payment lines stay)',
    led8.indexOf("<b>Balance due: ' + tot(summary.balance, currency) + '</b>'") > 0 && led8.indexOf("(seeInsight ? e.running.toLocaleString('en-US', { minimumFractionDigits: 2 }) : 'Restricted') + '</td></tr>';") > 0
    && led8.indexOf("seeInsight ? e.running.toFixed(2) : 'Restricted'].join(','));") > 0 && led8.indexOf("{seeInsight ? e.running.toLocaleString('en-US', { minimumFractionDigits: 2 }) : 'Restricted'}</td>") > 0
    && led8.indexOf("(seeInsight ? ' worth ' + money(summary.draftValue, currency) : '')") > 0 && led8.indexOf("Balance due: ' + money(summary.balance, currency)") < 0);

  console.log('\n' + pass + ' passed, ' + failN + ' failed');
  process.exit(failN ? 1 : 0);
})().catch(function (e) { console.error(e); process.exit(1); });

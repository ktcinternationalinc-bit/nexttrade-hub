// v55.83-AFI — Max 9 Dec 2026 (relayed verbatim):
//   "In the work feed, I should only see the stuff that's associated to me that I've become either a backup or I'm the main person ...
//    Otherwise, I shouldn't see everybody's work feed. I only see my stuff. Secondly, the AR and overdue invoices on the top part there,
//    that's only for someone who has super admin or has the specific Egyptian accounting."
//   "They shouldn't see anything dealing with the Egyptian business if they don't have the Egyptian treasury link on their dashboard."
//   + "Open accounts is open. It's not an Egyptian treasury thing. It's anybody with accounting in either one can see it."
// PROVES (pure rules + the source of the screens and routes; no network, no live data, no SQL):
//   1. mineOnly: only the task groups the person owns (primary) or backs up — the super admin too; owners not read → nothing;
//      work with no owner is named (unowned) so the person who sets owners is told;
//   2. Resolved keeps its task group so it can be filtered the same way; WorkFeed uses mineOnly with the loaded owners list;
//   3. the Egypt rule: super admin or the Treasury switch; server twin fails closed; Open Accounts is NOT an Egypt screen;
//   4. page.jsx: Egypt screens hidden without the rule; the top ticker (A/R, OVERDUE) / money tiles need it; the bell, search,
//      bank-confirmation card and personal "my sales" follow it;
//   5. server: the assistants' read scope, the AI reports tools and the Nadia watch scan follow it.
var path = require('path'); var fs = require('fs'); var Module = require('module');
var root = path.join(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
require.extensions['.css'] = function (m) { m.exports = {}; };
function stub(file, exp) { var id = require.resolve(file); var m0 = new Module(id); m0.filename = id; m0.loaded = true; m0.exports = exp; require.cache[id] = m0; }
stub('@supabase/supabase-js', { createClient: function () { return {}; } });
var pass = 0, failN = 0;
function check(label, cond, extra) { if (cond) { pass++; } else { failN++; } console.log((cond ? '  ✓ ' : '  ✗ FAIL: ') + label + (cond ? '' : '  ' + JSON.stringify(extra === undefined ? '' : extra).substring(0, 700))); }
function R(f) { return fs.readFileSync(path.join(root, f), 'utf8').split('\r\n').join('\n'); }
console.log('AFI — work feed = only my tasks; Egypt only with the Egypt Treasury switch');

var F = require(path.join(root, 'src/lib/work-feed.js'));
var E = require(path.join(root, 'src/lib/egypt-access.js'));
var G = require(path.join(root, 'src/lib/assistant-guard.js'));
var WF = require(path.join(root, 'src/components/WorkFeed.jsx'));

// ---- 1. mineOnly ----
var ME = 'u-me', OTHER = 'u-other', BOSS = 'u-boss';
function grp(key, n, lane) { var items = []; for (var i = 0; i < n; i++) { items.push({ key: key + ':' + i, title: key + ' ' + i, stuck: i === 0 }); } return { key: key, title: 'Title ' + key, lane: lane, items: items }; }
var full = F.tally([grp('bill_validate', 3), grp('wire_sign', 2), grp('bill_ready', 4, 'pay'), grp('order_preload', 1), grp('inbound_bill_missing', 2)], { notice: '' });
var asg = { tasks: { bill_validate: { primary: ME, backup: OTHER }, wire_sign: { primary: OTHER, backup: ME }, bill_ready: { primary: OTHER, backup: null }, order_preload: { primary: null, backup: null } } };
var m1 = F.mineOnly(full, asg, ME);
check('1a: owner (primary) task kept', m1.feed.groups.some(function (g) { return g.key === 'bill_validate'; }));
check('1b: backup task kept', m1.feed.groups.some(function (g) { return g.key === 'wire_sign'; }));
check('1c: someone else\'s task removed (bills not paid owned by another person)', !m1.feed.groups.some(function (g) { return g.key === 'bill_ready'; }) && m1.feed.payTotal === 0);
check('1d: totals counted again from what is left (3 + 2 = 5)', m1.feed.total === 5 && m1.feed.stuck === 2, m1.feed);
check('1e: tasks with no owner go to nobody, and are named as unowned (with counts)', !m1.feed.groups.some(function (g) { return g.key === 'order_preload' || g.key === 'inbound_bill_missing'; }) &&
  m1.unowned.length === 2 && m1.unowned.some(function (u) { return u.key === 'order_preload' && u.n === 1; }) && m1.unowned.some(function (u) { return u.key === 'inbound_bill_missing' && u.n === 2; }), m1.unowned);
check('1f: the super admin is not special — owns nothing → sees nothing (Max: "I only see my stuff")', F.mineOnly(full, asg, BOSS).feed.total === 0 && F.mineOnly(full, asg, BOSS).feed.groups.length === 0);
check('1g: owners not read / unreadable → nothing shown (never everybody\'s work), no unowned guess', F.mineOnly(full, null, ME).feed.total === 0 && F.mineOnly(full, null, ME).unowned.length === 0);
check('1h: no person → nothing', F.mineOnly(full, asg, null).feed.total === 0);
check('1i: the inbound notice survives the cut', F.mineOnly(full, asg, ME).feed.inbound && F.mineOnly(full, asg, ME).feed.inbound.notice === '');
check('1j: no feed yet → no feed, no throw', F.mineOnly(null, asg, ME).feed === null && F.mineOnly(undefined, null, ME).unowned.length === 0);

// ---- 2. Resolved keeps its group; WorkFeed wiring ----
var before = F.tally([grp('bill_validate', 2)]);
var after = F.tally([{ key: 'bill_validate', title: 'Title bill_validate', items: [before.groups[0].items[1]] }]);
var cmp = F.compareFeed(before, after, null);
var res = F.addResolved([], cmp.fixed, after, '10:00');
check('2a: a resolved item remembers its task group', res.length === 1 && res[0].group === 'bill_validate', res);
var wf = R('src/components/WorkFeed.jsx');
check('2b: WorkFeed cuts the feed with mineOnly, using the owners list only once it was read', /var mineCut = mineOnly\(feed, asgState === 'ok' \? asg : null, feedUser\);/.test(wf) && /feed = feed \? mineCut\.feed : feed;/.test(wf));
check('2c: the cut comes after orders / inbound are merged and before the counts', wf.indexOf('var mineCut = mineOnly(') > wf.indexOf('since = orders?.verdict || since;') && wf.indexOf('var mineCut = mineOnly(') < wf.indexOf('var total = feed ? feed.total : 0;'));
check('2d: Resolved shows only my task groups', /resolved = resolved\.filter\(function \(r\) \{ return !!\(r && r\.group && mine\[r\.group\]\); \}\);/.test(wf));
check('2e: a team member\'s feed is cut to THAT member\'s tasks (feedUser)', /var mine = myAssignments\(asg, feedUser\);/.test(wf) && /mineOnly\(feed, [^)]*feedUser\)/.test(wf));
check('2f: loading / failed owners list is said plainly (nothing silently empty)', /data-testid="feed-owners-loading"/.test(wf) && /data-testid="feed-owners-failed"/.test(wf) && /setAsgState\(ok \? 'ok' : 'failed'\)/.test(wf));
check('2g: the person who sets owners is told about work with no owner', /editor && asgState === 'ok' && unowned\.length > 0/.test(wf) && /data-testid="feed-unowned"/.test(wf));
check('2h: the header says the feed is only your owned / backup tasks', /Only the tasks you own or back up/.test(wf));

// ---- 3. the Egypt rule ----
check('3a: super admin → yes', E.egyptAllowed(true, {}) === true);
check('3b: Treasury ON → yes; Treasury off / missing → no', E.egyptAllowed(false, { Treasury: true }) === true && E.egyptAllowed(false, { Treasury: false }) === false && E.egyptAllowed(false, {}) === false && E.egyptAllowed(false, null) === false);
check('3c: Sales / Checks / Egypt Bank / View Financial Reports alone are not the Egypt Treasury link', E.egyptAllowed(false, { Sales: true, Checks: true, 'Egypt Bank': true, 'View Financial Reports': true }) === false);
check('3d: server twin: super admin yes; Treasury ON yes; explicit OFF wins; failed read refuses', E.egyptAllowedCtx({ isSuperAdmin: true }) === true &&
  E.egyptAllowedCtx({ isSuperAdmin: false, mp: { Treasury: true }, deny: {} }) === true && E.egyptAllowedCtx({ isSuperAdmin: false, mp: { Treasury: true }, deny: { Treasury: true } }) === false &&
  E.egyptAllowedCtx({ isSuperAdmin: false, mp: { Treasury: true }, deny: {}, readError: 'x' }) === false && E.egyptAllowedCtx(null) === false);
check('3e: Egypt screens = Treasury, Egypt Bank, Checks, Debts, Sales — Open Accounts is NOT one (Max: shared by both businesses)', ['treasury', 'egyptbank', 'checks', 'debts', 'sales'].every(function (t) { return E.EGYPT_TABS.indexOf(t) >= 0; }) && E.EGYPT_TABS.indexOf('openaccounts') < 0 && E.EGYPT_TABS.indexOf('accounting') < 0);
check('3f: the Egypt rule file is browser- and server-safe (no "use client")', !/^\s*['"]use client['"]/m.test(R('src/lib/egypt-access.js')));
var acc = WF.feedAccess(false, { 'View Financial Reports': true }, 'staff');
var cut = WF.withoutEgypt(acc);
check('3g: work feed: the Egypt invoices task is removed without the Egypt rule, the card gate itself unchanged', acc.canInvoices === true && cut.canInvoices === false && cut.any === false && WF.withoutEgypt(WF.feedAccess(true, {}, 'super_admin')).canInvoices === false);
check('3h: WorkFeed applies withoutEgypt for the viewer (personal and team view)', /if \(!egyptAllowed\(isSuper, props\.modulePerms\)\) \{\s*personalAccess = withoutEgypt\(personalAccess\);\s*acc = withoutEgypt\(acc\);/.test(wf));

// ---- 4. page.jsx ----
var page = R('src/app/page.jsx');
check('4a: one Egypt flag on the page from the shared rule', /const seeEgypt = egyptAllowed\(isSuperAdmin, modulePerms\);/.test(page) && /from '\.\.\/lib\/egypt-access'/.test(page));
check('4b: Full Dashboard (top ticker A/R / OVERDUE / CHECKS PEND, money tiles) needs the Egypt rule too', /seeFullDashboard = seeFullDashboard === true && seeEgypt;/.test(page) && /\{tab === 'dashboard' && seeFullDashboard && \(/.test(page));
check('4c: the narrowing runs before any screen reads it (nothing reads it between the hook and the rule)', (function () {
  var a = page.indexOf('= useBankVisibility();'), b = page.indexOf('seeFullDashboard = seeFullDashboard === true && seeEgypt;');
  var code = page.slice(a + 30, b).split('\n').filter(function (l) { return !/^\s*\/\//.test(l); }).join('\n');
  return a > 0 && b > a && code.indexOf('seeFullDashboard') < 0; })());
check('4d: Egypt screens hidden from the menu without the rule (as well as their own switch)', /if \(EGYPT_TABS\.indexOf\(t\.id\) >= 0 && !egyptAllowed\(false, modulePerms\)\) \{ return false; \}/.test(page));
check('4e: alerts bell: overdue Egypt invoices and checks only with the rule', /const overdueCount = !seeEgypt \? 0 :/.test(page) && /const overdueChecks = !seeEgypt \? \[\] :/.test(page) && /const dueTomorrowChecks = !seeEgypt \? \[\] :/.test(page));
check('4f: search: invoices and Egypt bank only with the rule', /const canSeeBank = seeEgypt && \(/.test(page) && /const canSeeSales = seeEgypt && \(/.test(page) && /placeholder=\{seeEgypt/.test(page));
check('4g: invoices-awaiting-bank-confirmation card only with the rule', /\{seeEgypt && <PendingBankConfirmationsWidget/.test(page));
check('4h: personal dashboard "my sales" gets Egypt invoices only with the rule (both places)', page.split('invoices={seeEgypt ? invoices : []} customers={customers}').length === 3);
check('4i: greeting / check reminders need the rule (admin role alone no longer shows Egypt checks)', /const hasTreasury = seeEgypt && \(/.test(page) && /const hasSales = seeEgypt && \(/.test(page) && /const hasChecks = seeEgypt && \(/.test(page) && /const hasTreasuryAccess = seeEgypt && \(/.test(page));
check('4j: Open Accounts keeps its own gate (not tied to Egypt)', !/openaccounts[^\n]{0,80}egyptAllowed/.test(page));

// ---- 5. server ----
function ctxOf(role, on, off, extra) { return Object.assign({ role: role, isSuperAdmin: role === 'super_admin', mp: on || {}, deny: off || {} }, extra || {}); }
var s1 = G.readScope(ctxOf('team', { Sales: true, Checks: true, Debts: true }));
check('5a: assistants: Sales / Checks / Debts without the Egypt Treasury switch → none of them read', s1.sales === false && s1.checks === false && s1.debts === false && s1.treasury === false);
var s2 = G.readScope(ctxOf('team', { Sales: true, Treasury: true, Debts: true }));
check('5b: with the Treasury switch they are read as before', s2.sales === true && s2.treasury === true && s2.checks === true && s2.debts === true);
check('5c: super admin reads all', G.readScope(ctxOf('super_admin')).sales === true && G.readScope(ctxOf('super_admin')).checks === true);
var fl = G.changeRule(ctxOf('team', { Sales: true, 'Edit Invoices': true }), { type: 'flag_invoice' }, 'x');
check('5d: flagging an Egypt invoice needs the Treasury switch, with no invoices.edit way around it', fl.ok === false && fl.status === 403 && !fl.tryPerm);
var rep = R('src/app/api/ai/reports/route.js');
check('5e: AI reports: invoices / payments / statements / checks tools refuse without the Egypt rule (verified sign-in)', /var EGYPT_TOOLS = \{ list_invoices: 1, list_payments: 1, customer_statement: 1, list_checks: 1 \}/.test(rep) &&
  /if \(EGYPT_TOOLS\[name\] && gate\.via !== 'cron'\) \{\s*var egyptCtx = await loadUserPermissions\(db, userId\);\s*if \(!egyptAllowedCtx\(egyptCtx\)\) \{ return \{ permission_denied: true/.test(rep) &&
  rep.indexOf('if (EGYPT_TOOLS[name]') > rep.indexOf('var gate = await assertPermission(db, userId, permKey, req);'));
var nw = R('src/app/api/nadia/watch/route.js');
check('5f: Nadia watch: Egypt money alerts only for people with the rule; briefings keep tickets but drop Egypt invoices / checks', /if \(moneyOk && egyptOk\) try \{/.test(nw) && /if \(!egyptOk\) \{ ctx\.invoices = \[\]; ctx\.checks = \[\]; \}/.test(nw) && /egyptOk = egyptAllowedCtx\(ctxR\)/.test(nw));

console.log('\n' + pass + ' passed, ' + failN + ' failed');
process.exit(failN ? 1 : 0);

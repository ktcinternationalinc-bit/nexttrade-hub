// v55.83-ABG — the new menu shows each person EXACTLY the Accounting screens the old button strip shows them.
// The old rules are not copied here: they are cut out of the real AccountingTab.jsx source and run. The new rules are the real
// src/lib/accounting-nav-visibility.js. Both are run over thousands of permission mixes and must agree on every screen.
// The one intended difference: Cash on Hand. Today it has no strip button at all (it is missing from the strip's groups); the new
// menu shows it to the people AccountingTab already builds that screen for (super admin, or "Bank: See private accounts").
// Run: node __tests__/test-v55-83-abg-frame-parity.js
var fs = require('fs'); var path = require('path');
var R = function (f) { return fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n'); };
var pass = 0, fail = 0; function ok(c, m) { if (c) { pass++; } else { fail++; if (fail <= 25) { console.log('  ✗ ' + m); } } }
function loadEsm(src) {
  var names = [];
  var cjs = src.replace(/^import[^\n]*\n/gm, '')
    .replace(/export function ([a-zA-Z0-9_]+)/g, function (m, n) { names.push(n); return 'function ' + n; })
    .replace(/export var ([a-zA-Z0-9_]+)/g, function (m, n) { names.push(n); return 'var ' + n; });
  cjs += '\n;module.exports = {' + names.map(function (n) { return n + ': ' + n; }).join(',') + '};';
  var mod = { exports: {} };
  new Function('module', 'exports', cjs)(mod, mod.exports); // eslint-disable-line no-new-func
  return mod.exports;
}
var accessSrc = R('src/lib/accounting-access.js'); var marginSrc = R('src/lib/margin-visibility.js');
var A = loadEsm(accessSrc); var M = loadEsm(marginSrc);
var N = loadEsm(accessSrc + '\n' + marginSrc + '\n' + R('src/lib/accounting-nav-visibility.js'));

// ── the OLD rules, cut out of the real AccountingTab ──
var acc = R('src/components/AccountingTab.jsx');
var a0 = acc.indexOf('  var tabs = ['); var a1 = acc.indexOf('  if (!hasAnyAccounting) {');
ok(a0 > 0 && a1 > a0, 'AccountingTab: the tabs / permissions block was found');
var block = acc.substring(a0, a1);
var f0 = acc.indexOf('tabs.filter(function (t) { return hubAllows(t[0])'); var f1 = acc.indexOf('.forEach(function (t2)', f0);
ok(f0 > 0 && f1 > f0, 'AccountingTab: the strip filter was found');
var filterExpr = acc.substring(f0, f1);
var oldVisible = new Function('props', 'mayViewWaveHistory', 'financialAccess', 'process', 'acctAccess', 'screenHub', 'canOpenTypedPnl', // eslint-disable-line no-new-func
  block + '\n var __shown = ' + filterExpr + '.map(function (t) { return t[0]; });' +
  '\n var __grouped = {}; TAB_GROUPS.forEach(function (g) { g[1].forEach(function (k) { __grouped[k] = 1; }); });' +
  '\n return { access: hasAnyAccounting, strip: hasAnyAccounting ? __shown.filter(function (k) { return __grouped[k]; }) : [], built: tabs.map(function (t) { return t[0]; }) };');

// the lib lists every screen AccountingTab has
var everyKey = oldVisible({ modulePerms: {}, isSuperAdmin: true, userProfile: { role: 'super_admin' } }, true, { canViewFullDashboard: true, isVerifiedSuperAdmin: true },
  { env: { NEXT_PUBLIC_CLICKBOOKS_US_ENABLED: 'true', NEXT_PUBLIC_CLICKBOOKS_US_REPORTS_ENABLED: 'true' } }, A.acctAccess, A.screenHub, M.canOpenTypedPnl).built;
ok(everyKey.slice().sort().join(',') === N.ACCOUNTING_KEYS.slice().sort().join(','), 'the menu rules know every Accounting screen (code: ' + everyKey.length + ', menu rules: ' + N.ACCOUNTING_KEYS.length + '). Missing: ' +
  everyKey.filter(function (k) { return N.ACCOUNTING_KEYS.indexOf(k) < 0; }).join(',') + ' / extra: ' + N.ACCOUNTING_KEYS.filter(function (k) { return everyKey.indexOf(k) < 0; }).join(','));

// ── thousands of people ──
var PERMS = ['accounting.view', 'accounting.clickbooks.access', 'accounting.wavehub.access', 'accounting.view_totals', 'accounting.view_invoicing', 'pnl.view', 'pnl.view_margin', 'pnl.view_revenue',
  'pnl.open_typed', 'bank.view_private', 'bank.classify', 'bills.view', 'bills.manage', 'journals.prepare', 'journals.approve', 'wires.view', 'wires.prepare', 'wires.signoff', 'wires.send',
  'audit.view', 'company.nextrade.view', 'company.nextrade.manage', 'company.rtm.view', 'company.rtm.manage', 'orders.monitor', 'orders.manage', 'wave.sync.view'];
var seed = 20261202; function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }
var people = 0; var cashShown = 0;
function check(isSuper, mp, role, fin, env, wave) {
  people++;
  var old = oldVisible({ modulePerms: mp, isSuperAdmin: isSuper, userProfile: { role: role } }, wave, fin,
    { env: { NEXT_PUBLIC_CLICKBOOKS_US_ENABLED: env.cb ? 'true' : 'false', NEXT_PUBLIC_CLICKBOOKS_US_REPORTS_ENABLED: env.rep ? 'true' : 'false' } }, A.acctAccess, A.screenHub, M.canOpenTypedPnl);
  var ctx = { isSuper: isSuper, mp: mp, role: role, canViewFullDashboard: fin.canViewFullDashboard, isVerifiedSuperAdmin: fin.isVerifiedSuperAdmin, clickbooksEnabled: env.cb, reportsEnabled: env.cb && env.rep, mayViewWaveHistory: wave };
  var neu = N.accountingVisibleKeys(ctx);
  var who = JSON.stringify({ isSuper: isSuper, mp: mp, fin: fin, env: env, wave: wave });
  N.ACCOUNTING_KEYS.forEach(function (k) {
    var inNew = neu.indexOf(k) >= 0;
    if (k === 'cash') {
      // intended: shown exactly when AccountingTab builds that screen for this person and Accounting is open to them
      var want = old.access && old.built.indexOf('cash') >= 0 && (isSuper || mp['pnl.view_revenue'] !== false);
      if (inNew) { cashShown++; }
      ok(inNew === want, 'Cash on Hand: menu ' + inNew + ', expected ' + want + ' for ' + who);
      return;
    }
    ok(inNew === (old.strip.indexOf(k) >= 0), k + ': new menu ' + inNew + ' but the old strip ' + (old.strip.indexOf(k) >= 0) + ' for ' + who);
  });
  if (!old.access) { ok(neu.length === 0, 'Accounting locked → no Accounting screen in the menu, for ' + who); }
}
var FINS = [{ canViewFullDashboard: false, isVerifiedSuperAdmin: false }, { canViewFullDashboard: true, isVerifiedSuperAdmin: false }, { canViewFullDashboard: true, isVerifiedSuperAdmin: true }];
var ENVS = [{ cb: true, rep: true }, { cb: true, rep: false }, { cb: false, rep: true }, { cb: false, rep: false }];
// named people
check(true, {}, 'super_admin', FINS[2], ENVS[0], true);
check(false, {}, 'staff', FINS[0], ENVS[0], false);
check(false, { 'accounting.clickbooks.access': true }, 'admin', FINS[0], ENVS[0], false);
check(false, { 'accounting.wavehub.access': true }, 'staff', FINS[0], ENVS[0], false);
check(false, { 'accounting.clickbooks.access': true, 'bills.view': true }, 'staff', FINS[0], ENVS[0], false);
check(false, { 'accounting.view': true, 'pnl.view': true, 'pnl.view_revenue': false }, 'staff', FINS[0], ENVS[0], false); // the researcher
check(false, { 'accounting.clickbooks.access': true, 'bank.view_private': true }, 'staff', FINS[1], ENVS[0], false);
check(false, { 'bills.view': true, 'wires.view': true, 'pnl.view': true }, 'admin', FINS[1], ENVS[0], true); // switches without Accounting access
// random people
for (var i = 0; i < 6000; i++) {
  var mp = {}; var dense = rnd();
  PERMS.forEach(function (pk) { var x = rnd(); if (x < dense * 0.8) { mp[pk] = true; } else if (x > 0.93) { mp[pk] = false; } });
  if (rnd() < 0.7) { mp[rnd() < 0.5 ? 'accounting.clickbooks.access' : 'accounting.wavehub.access'] = true; }
  check(rnd() < 0.05, mp, rnd() < 0.3 ? 'admin' : 'staff', FINS[Math.floor(rnd() * 3)], ENVS[Math.floor(rnd() * 4)], rnd() < 0.3);
}
ok(cashShown > 0, 'the test did exercise Cash on Hand being shown');
console.log('\nv55.83-ABG frame parity: ' + people + ' people × ' + N.ACCOUNTING_KEYS.length + ' Accounting screens — ' + pass + ' passed, ' + fail + ' failed');
if (fail > 0) { process.exit(1); } console.log('ALL PASS');

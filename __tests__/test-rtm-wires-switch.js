// v55.83-AEH (Max, 7 Dec 2026: "RTM wires... give it to haitham and yasmine" → "Build an RTM-only switch").
// A sensitive switch, company.rtm.wires, opens Accounting → RTM Wires WITHOUT the wider "financial totals" and "Advances & fees"
// switches. It still needs RTM books + Bills; only the super admin can switch it on; no role ever grants it.
// Real menu rule + real permission resolver, wiring checks on both RTM routes and the two Settings screens. No network, no data.
// Run: node __tests__/test-rtm-wires-switch.js
const fs = require('node:fs');
const path = require('node:path');
const { transform } = require('sucrase');

const ROOT = path.resolve(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
let pass = 0, fail = 0;
function check(name, ok) { if (ok) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name); } }

function loader(stubs) {
  const modules = new Map();
  function load(file) {
    file = path.resolve(ROOT, file);
    if (modules.has(file)) return modules.get(file).exports;
    const code = transform(fs.readFileSync(file, 'utf8'), { transforms: ['imports'] }).code;
    const mod = { exports: {} }; modules.set(file, mod);
    function req(name) {
      const base = path.basename(name).replace(/\.js$/, '');
      if (stubs[base]) return stubs[base];
      if (name.startsWith('.')) return load(path.resolve(path.dirname(file), name.endsWith('.js') ? name : name + '.js'));
      if (stubs[name]) return stubs[name];
      throw new Error('unexpected import ' + name);
    }
    new Function('require', 'module', 'exports', code)(req, mod, mod.exports);
    return mod.exports;
  }
  return load;
}
const load = loader({});

console.log('\n1 · Menu: RTM Wires shows with the RTM-only switch');
const nav = load('src/lib/accounting-nav-visibility.js');
const vis = mp => nav.accountingScreenVisible('rtm_wires', { isSuper: false, mp, role: 'team' });
const base = { 'accounting.clickbooks.access': true, 'accounting.wavehub.access': true, 'company.rtm.view': true, 'bills.view': true };
check('RTM books + Bills alone → hidden (unchanged)', vis(base) === false);
check('… + RTM Wires switch → shown', vis(Object.assign({ 'company.rtm.wires': true }, base)) === true);
check('… + financial totals (old way) → still shown', vis(Object.assign({ 'accounting.view_totals': true }, base)) === true);
check('RTM Wires switch WITHOUT RTM books → hidden', vis({ 'accounting.clickbooks.access': true, 'company.rtm.wires': true, 'bills.view': true }) === false);
check('RTM Wires switch WITHOUT Bills → hidden', vis({ 'accounting.clickbooks.access': true, 'company.rtm.wires': true, 'company.rtm.view': true }) === false);
check('super admin → shown', nav.accountingScreenVisible('rtm_wires', { isSuper: true, mp: {} }) === true);
check('RTM Wires switch WITHOUT any Accounting book → hidden', vis({ 'company.rtm.wires': true, 'company.rtm.view': true, 'bills.view': true }) === false);

console.log('\n2 · Permission resolver: sensitive, never from a role');
const sp = load('src/lib/server-permissions.js');
check('company.rtm.wires is a sensitive switch', sp.isSensitivePerm('company.rtm.wires') === true);
check('a person with the switch has it', sp.userHasPermission({ role: 'team', mp: { 'company.rtm.wires': true }, deny: {} }, 'company.rtm.wires') === true);
check('admin role alone does NOT grant it', sp.userHasPermission({ role: 'admin', mp: {}, deny: {} }, 'company.rtm.wires') === false);
check('team role alone does NOT grant it', sp.userHasPermission({ role: 'team', mp: {}, deny: {} }, 'company.rtm.wires') === false);
check('the switch does NOT give financial totals', sp.userHasPermission({ role: 'team', mp: { 'company.rtm.wires': true }, deny: {} }, 'accounting.view_totals') === false);
check('the switch does NOT give Advances & fees', sp.userHasPermission({ role: 'team', mp: { 'company.rtm.wires': true }, deny: {} }, 'advances.manage') === false);

console.log('\n3 · Both RTM routes accept the switch in place of totals / advances, and only there');
for (const f of ['src/app/api/accounting/rtm-wire-plans/route.js', 'src/app/api/accounting/rtm-bank-reconciliation/route.js']) {
  const s = read(f); const n = path.basename(path.dirname(f));
  check(n + ': reads company.rtm.wires', s.includes("const rtmWiresOnly = await allowed('company.rtm.wires');"));
  check(n + ': totals check skipped only with the switch', s.includes("if (!rtmWiresOnly && !await allowed(key))"));
  check(n + ': manage still needs RTM manage + Bills manage', /canManage = await allowed\('company\.rtm\.manage'\) && \(rtmWiresOnly \|\| await allowed\('advances\.manage'\)\) && await allowed\('bills\.manage'\)/.test(s));
  check(n + ': RTM access still required', s.includes("if (!await allowed('company.rtm.view') && !await allowed('company.rtm.manage'))"));
}
const others = ['src/app/api/accounting/bills/route.js', 'src/app/api/accounting/wire-packages/route.js'];
check('no other route reads the switch', others.every(f => !fs.existsSync(path.join(ROOT, f)) || !read(f).includes('company.rtm.wires')));

console.log('\n4 · Screens: Accounting tab + Settings');
const acc = read('src/components/AccountingTab.jsx');
check('Accounting tab opens RTM Wires with the switch', acc.includes("(mp['accounting.view_totals'] === true || mp['company.rtm.wires'] === true)"));
const panel = read('src/components/BankingAccessPanel.jsx');
check('Banking & Accounting Access lists “RTM Wires 🔒” as sensitive', /key: 'company\.rtm\.wires', label: 'RTM Wires 🔒'[^\n]*sensitive: true/.test(panel));
check('… placed in group 7 after Advances & fees', panel.indexOf("key: 'company.rtm.wires'") > panel.indexOf("key: 'advances.manage'"));
check('Settings: only the super admin switches it on', read('src/components/SettingsTab.jsx').includes("'company.rtm.wires': true }"));

console.log('\n' + pass + ' passed, ' + fail + ' failed');
if (fail) process.exit(1);

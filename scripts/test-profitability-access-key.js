// Node-only regression against the component's actual access-key and cache-clear expressions.
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const babel = require('next/dist/compiled/babel/core');

const source = fs.readFileSync(path.join(__dirname, '../src/components/ProfitabilityCashFlowTab.jsx'), 'utf8');
const ast = babel.parseSync(source, { babelrc: false, configFile: false, parserOpts: { plugins: ['jsx'] } });
const nodes = [];
function walk(node) {
  if (!node || typeof node !== 'object') return;
  if (node.type) nodes.push(node);
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') walk(value);
  }
}
walk(ast);
const declaration = nodes.find(node => node.type === 'VariableDeclarator' && node.id.name === 'accessKey');
assert(declaration?.init, 'Component must declare accessKey');
const accessKey = new Function('userId', 'userProfile', 'isSuperAdmin', 'modulePerms',
  `return (${source.slice(declaration.init.start, declaration.init.end)});`);
const permissions = { 'pnl.view': true, 'bills.view': true, 'accounting.view_invoicing': false };
const key = (overrides = {}) => {
  const args = { userId: 'user-1', userProfile: { role: 'staff' }, isSuperAdmin: false, modulePerms: permissions, ...overrides };
  return accessKey(args.userId, args.userProfile, args.isSuperAdmin, args.modulePerms);
};
let passed = 0;
function test(name, run) { run(); passed += 1; console.log(`PASS ${name}`); }

test('identical reordered permissions retain the key and cached report for staff and superadmin', () => {
  const before = JSON.stringify(permissions);
  const reordered = Object.fromEntries(Object.entries(permissions).reverse());
  for (const identity of [{}, { userProfile: { role: 'super_admin' }, isSuperAdmin: true }]) {
    const cachedReport = { report: { schemaVersion: 1 }, successfulAt: '2026-12-01T12:00:00Z' };
    const cache = { [key(identity)]: cachedReport };
    assert.equal(key({ ...identity, modulePerms: reordered }), key(identity));
    assert.equal(cache[key({ ...identity, modulePerms: reordered })], cachedReport);
  }
  assert.equal(JSON.stringify(permissions), before, 'Key calculation must not mutate permissions');
});
test('permission revocation changes the key', () => {
  assert.notEqual(key({ modulePerms: { ...permissions, 'pnl.view': false } }), key());
  const removed = { ...permissions };
  delete removed['pnl.view'];
  assert.notEqual(key({ modulePerms: removed }), key());
});
test('permission grant changes the key', () => {
  assert.notEqual(key({ modulePerms: { ...permissions, 'accounting.view_invoicing': true } }), key());
  assert.notEqual(key({ modulePerms: { ...permissions, 'bank.classify': true } }), key());
});
test('user change changes the key', () => assert.notEqual(key({ userId: 'user-2' }), key()));
test('role change changes the key', () => assert.notEqual(key({ userProfile: { role: 'super_admin' } }), key()));
test('superadmin flag change changes the key', () => assert.notEqual(key({ isSuperAdmin: true }), key()));
test('access-key changes still clear the report cache', () => {
  const effects = nodes.filter(node => node.type === 'CallExpression' && node.callee.name === 'useEffect'
    && node.arguments[1]?.type === 'ArrayExpression'
    && node.arguments[1].elements.length === 1 && node.arguments[1].elements[0]?.name === 'accessKey');
  assert.equal(effects.length, 1, 'Keep the access-key invalidation effect');
  let callback;
  let dependencies;
  let cleared;
  new Function('useEffect', 'setResults', 'accessKey', source.slice(effects[0].start, effects[0].end))(
    (fn, deps) => { callback = fn; dependencies = deps; }, value => { cleared = value; }, key());
  assert.deepEqual(dependencies, [key()]);
  callback();
  assert.deepEqual(cleared, {});
});
console.log(`\n${passed} passed. No browser, network, or database access.`);

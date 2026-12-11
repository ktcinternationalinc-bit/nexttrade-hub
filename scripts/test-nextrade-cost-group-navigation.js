// Synthetic real-component hooks. No browser, network, source writes, or database.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const { transform } = require('sucrase');
require('sucrase/register');
const { assembleProfitability } = require('../src/lib/profitability-assemble');
const { buildNexttradeProductCosts } = require('../src/lib/profitability-cash-source');
const { KTC_EXPENSES_CHANGED } = require('../src/lib/expense-report-events');

let passed = 0;
const timers = new Map(); let timerId = 0;
const scrolls = [], focuses = [], windowScrolls = [];
let currentTree;
function nodes(tree, result = []) {
  if (Array.isArray(tree)) tree.forEach(child => nodes(child, result));
  else if (React.isValidElement(tree)) { result.push(tree); if (tree.props.children !== undefined) nodes(tree.props.children, result); }
  return result;
}
function words(tree) {
  if (Array.isArray(tree)) return tree.map(words).join('');
  if (React.isValidElement(tree)) return words(tree.props.children);
  return typeof tree === 'string' || typeof tree === 'number' ? String(tree) : '';
}
const windowListeners = new Map();
global.window = { scrollY: 420, scrollTo: (...args) => windowScrolls.push(args),
  addEventListener(type, listener) {
    if (!windowListeners.has(type)) windowListeners.set(type, new Set());
    windowListeners.get(type).add(listener);
  },
  removeEventListener(type, listener) { windowListeners.get(type)?.delete(listener); },
  dispatchEvent(event) { [...(windowListeners.get(event.type) || [])].forEach(listener => listener(event)); return true; },
};
global.CustomEvent = class { constructor(type, options) { this.type = type; this.detail = options.detail; } };
global.document = { body: { style: {} }, querySelectorAll: () => [], getElementById(id) {
  const node = nodes(currentTree).find(node => node.props.id === id);
  return node ? { style: {}, scrollIntoView: () => scrolls.push(id), focus: () => {
    assert.equal(node.props.tabIndex, -1, 'Target must accept keyboard focus'); focuses.push(id);
  } } : null;
} };
const timeout = (fn, delay) => { const id = ++timerId; timers.set(id, { fn, delay }); return id; };
const clearTimeoutFake = id => timers.delete(id);
function runTimers(delay) {
  for (const [id, timer] of timers) if (timer.delay === delay) { timers.delete(id); timer.fn(); }
}
const stubs = new Map();
function child(name) {
  if (!stubs.has(name)) {
    const Component = () => null; Object.defineProperty(Component, 'name', { value: name });
    stubs.set(name, { __esModule: true, default: Component, fetchHistory: async () => ({}), rtmAdjust: x => x, foldUnc: x => x });
  }
  return stubs.get(name);
}
function component(filename, hooks, overrides) {
  const source = fs.readFileSync(path.join(__dirname, '../src/components', filename + '.jsx'), 'utf8');
  const compiled = transform(source, { transforms: ['jsx', 'imports'] }).code;
  const module = { exports: {} };
  const load = name => {
    if (name === 'react') return hooks;
    if (Object.hasOwn(overrides, name)) return overrides[name];
    if (name === './ProfitabilityEstimateSnapshotsPanel') return { __esModule: true, default: child('ProfitabilityEstimateSnapshotsPanel'), snapshotRecoveryScope: () => null, retainSnapshotRecoveryScope: () => [] };
    if (name === 'react-dom') return { createPortal: element => element };
    if (name.endsWith('.module.css')) return {};
    if (name === 'lucide-react') return require(name);
    if (name.startsWith('./')) return child(name.slice(2));
    if (name === '../lib/supabase') return { supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'synthetic' } } }) } } };
    if (name === '../lib/use-bank-visibility') return { useBankVisibility: () => ({}) };
    if (name === '../lib/hub-fetch') return { hubFetch: async () => ({ ok: true, json: async () => ({ ok: true, lines: [], categories: [] }) }) };
    if (name.startsWith('../lib/')) return require(path.join(__dirname, '../src/lib', name.slice(7)));
    throw new Error('Unexpected dependency ' + name);
  };
  new Function('require', 'module', 'exports', 'React', 'setTimeout', 'clearTimeout', compiled)(load, module, module.exports, hooks, timeout, clearTimeoutFake);
  return module.exports.default;
}
function harness(filename, initialProps, overrides = {}) {
  const slots = []; let index = 0, dirty = true, effects = [], props = initialProps, tree, alive = true;
  const hooks = { ...React,
    useState(initial) {
      const at = index++;
      if (!slots[at]) slots[at] = { value: typeof initial === 'function' ? initial() : initial, set: value => {
        assert(alive, 'No state update after unmount');
        const next = typeof value === 'function' ? value(slots[at].value) : value;
        if (!Object.is(next, slots[at].value)) { slots[at].value = next; dirty = true; }
      } };
      return [slots[at].value, slots[at].set];
    },
    useRef(initial) { const at = index++; if (!slots[at]) slots[at] = { current: initial }; return slots[at]; },
    useId() { return hooks.useRef('fixture-' + index).current; },
    useEffect(effect, deps) {
      const at = index++, old = slots[at];
      if (!old || !deps || deps.length !== old.deps?.length || deps.some((value, i) => !Object.is(value, old.deps[i]))) {
        slots[at] = { deps, cleanup: old?.cleanup };
        effects.push(() => { old?.cleanup?.(); slots[at].cleanup = effect(); });
      }
    },
    useMemo(fn, deps) {
      const at = index++, old = slots[at];
      if (!old || deps.some((value, i) => !Object.is(value, old.deps[i]))) slots[at] = { deps, value: fn() };
      return slots[at].value;
    },
    useCallback(fn, deps) { return hooks.useMemo(() => fn, deps); },
  };
  const Component = component(filename, hooks, overrides);
  function flush() {
    let renders = 0;
    while (dirty) {
      assert(++renders < 30, 'Hook render loop'); index = 0; dirty = false; effects = [];
      tree = Component(props); currentTree = tree; effects.forEach(effect => effect());
    }
    currentTree = tree; return tree;
  }
  return { flush, nodes: () => nodes(flush()), text: () => words(flush()),
    find: predicate => nodes(flush()).find(predicate),
    child: name => nodes(flush()).find(node => node.type === child(name).default),
    props(next) { props = { ...props, ...next }; dirty = true; return flush(); },
    async settle() { for (let i = 0; i < 18; i++) { await Promise.resolve(); flush(); } },
    unmount() { slots.forEach(slot => slot?.cleanup?.()); alive = false; },
  };
}
const target = { groupId: 'newer-af2c', productCode: 'AF2C', unit: 'lb', from: '2026-07-01', to: '2026-07-31' };
const setup = { groups: [
  { id: 'older-af2c', display_name: 'AF2C', created_at: '2026-06-01', active: true },
  { id: 'newer-af2c', display_name: 'af2c', created_at: '2026-06-02', active: true },
  { id: 'unrelated', display_name: 'Another product', active: true },
], groupCosts: [{ group_id: 'older-af2c', cost_per_lb: 0.25, commission_per_lb: 0, cost_unit: 'lb' }] };
function report(edit = true) { return { ...assembleProfitability(structuredClone(setup)), ok: true, can_edit: edit }; }
let reply, requests;
function reportFetch() {
  requests = [];
  global.fetch = (_url, options) => { requests.push(JSON.parse(options.body)); return new Promise(resolve => { reply = body => resolve({ json: async () => body }); }); };
}
async function test(name, fn) { await fn(); passed++; console.log('PASS ' + name); }

async function main() {
  await test('report cost workbench reuses guarded APIs and keeps rate setup separate from exact bill allocation', async () => {
    const calls = [], saved = [], open = [], closed = [];
    const p = harness('NextradeReportCostsPanel', { userId: 'reader', from: '2026-06-01', to: '2026-06-30',
      active: true, canManage: true, scopeKey: 'reader:scope', onSaved: value => saved.push(value),
      onOpenCostGroup: value => open.push(value), onClose: () => closed.push(true) }, {
      '../lib/hub-fetch': { hubFetch: async (url, options) => { calls.push({ url, body: JSON.parse(options.body), signal: options.signal }); return { ok: true, json: async () => ({ ok: true }) }; } },
    });
    const mapping = p.child('NextradeCostMappingPanel');
    assert(mapping.props.active); assert.equal(mapping.props.canManage, true); assert.equal(mapping.props.from, '2026-06-01');
    assert.equal(p.child('NextradeCostMatchPanel'), undefined);
    await mapping.props.request({ action: 'list', from: '2026-06-01', to: '2026-06-30', user_id: 'spoof' });
    assert.equal(calls[0].url, '/api/accounting/nextrade-cost-mapping'); assert.equal(calls[0].body.user_id, 'reader');
    mapping.props.onOpenCostGroup(target); assert.deepEqual(open, [target]);
    p.find(n => n.type === 'button' && words(n) === 'Exact supplier bill allocations').props.onClick();
    const match = p.child('NextradeCostMatchPanel'); assert(match.props.active);
    assert.equal(p.child('NextradeCostMappingPanel').props.active, false);
    await match.props.request({ action: 'list' }); assert.equal(calls[1].url, '/api/accounting/nextrade-cost-match');
    match.props.onSaved('changed'); assert.deepEqual(saved, ['changed']); assert.equal(calls.length, 2, 'Saving does not auto-fetch the report');
    p.find(n => n.props['aria-label'] === 'Close Nextrade product costs').props.onClick(); assert.equal(closed.length, 1);
    p.props({ active: false }); assert.equal(p.flush(), null); p.unmount();
  });
  await test('report opens the same canonical group and returns to the report, not the company books', async () => {
    const a = harness('AccountingTab', { deepLink: { sub: 'profitability_cash_flow' }, userProfile: { id: 'owner', role: 'super_admin' }, isSuperAdmin: true });
    a.child('ProfitabilityCashFlowTab').props.onOpenCostGroup(target);
    assert.deepEqual(a.child('ProfitabilityTab').props.costGroupTarget, target);
    assert.match(a.text(), /Profitability & Cash Flow/);
    assert.equal(a.child('ProfitabilityCashFlowTab').props.active, false);
    a.unmount();
  });
  await test('callback routes to existing setup, keeps Nextrade alive, Back restores scroll, and fresh tabs clear target', async () => {
    const a = harness('AccountingTab', { deepLink: { sub: 'nextrade' }, userProfile: { id: 'reader' }, modulePerms: { 'accounting.view': true, 'pnl.view': true } });
    const start = a.child('CompanyBooksTab');
    assert.equal(start.props.active, true); start.props.onOpenCostGroup(target);
    const p = a.child('ProfitabilityTab'); assert.deepEqual(p.props.costGroupTarget, target);
    const hidden = a.child('CompanyBooksTab');
    assert.equal(hidden.type, start.type); assert.equal(hidden.key, start.key); assert.equal(hidden.props.active, false);
    assert(a.find(n => n.props.style?.display === 'none' && nodes(n).includes(hidden)));
    a.find(n => n.type === 'button' && words(n).includes('Back to Nextrade')).props.onClick();
    assert.equal(a.child('CompanyBooksTab').props.active, true); assert.equal(a.child('ProfitabilityTab'), undefined);
    runTimers(60); assert.deepEqual(windowScrolls.at(-1), [0, 420]);
    a.child('CompanyBooksTab').props.onOpenCostGroup(target);
    a.find(n => n.type === 'button' && words(n).includes('Profitability (product')).props.onClick();
    assert.equal(a.child('ProfitabilityTab').props.costGroupTarget, null); a.unmount();
  });
  await test('pnl.view gates the callback and permission loss removes the destination', async () => {
    const a = harness('AccountingTab', { deepLink: { sub: 'nextrade' }, userProfile: { role: 'admin' }, modulePerms: { 'accounting.view': true, 'company.nextrade.manage': true } });
    assert.equal(a.child('CompanyBooksTab').props.onOpenCostGroup, undefined);
    a.props({ modulePerms: { 'accounting.view': true, 'pnl.view': true } });
    a.child('CompanyBooksTab').props.onOpenCostGroup(target); assert(a.child('ProfitabilityTab'));
    a.props({ modulePerms: { 'accounting.view': true } }); assert.equal(a.child('ProfitabilityTab'), undefined); a.unmount();
  });
  await test('Company Books forwards the callback and keeps inactive invoice panel identity', async () => {
    const open = () => {};
    const b = harness('CompanyBooksTab', { company: 'nextrade', userProfile: { id: 'reader' }, active: true, onOpenCostGroup: open });
    await b.settle(); b.find(n => n.type === 'button' && words(n) === 'Invoices').props.onClick();
    const p = b.child('NextradeInvoicesPanel'); assert.equal(p.props.onOpenCostGroup, open);
    b.props({ active: false }); assert.equal(b.child('NextradeInvoicesPanel').key, p.key);
    assert.equal(b.child('NextradeInvoicesPanel').props.active, false);
    b.props({ active: true }); assert.equal(b.child('NextradeInvoicesPanel').props.active, true); b.unmount();
  });
  await test('invoice and mapping filters survive inactivity without list refresh', async () => {
    const calls = []; const open = () => {};
    const p = harness('NextradeInvoicesPanel', { userProfile: { id: 'reader' }, active: true, onOpenCostGroup: open }, {
      '../lib/hub-fetch': { hubFetch: async (_url, options) => { calls.push(JSON.parse(options.body)); return { ok: true, json: async () => ({ ok: true, rows: [] }) }; } },
    });
    await p.settle(); assert.equal(calls.length, 1);
    p.find(n => n.type === 'input' && n.props.type === 'date').props.onChange({ target: { value: '2026-09-01' } });
    const before = p.child('NextradeCostMappingPanel'); assert.equal(before.props.onOpenCostGroup, open);
    p.props({ active: false }); const hidden = p.child('NextradeCostMappingPanel');
    assert.equal(hidden.type, before.type); assert.equal(hidden.props.active, false);
    p.props({ active: true }); await p.settle();
    assert.equal(p.child('NextradeCostMappingPanel').props.from, '2026-09-01'); assert.equal(calls.length, 1);
    assert.match(p.text(), /Filters changed/); p.unmount();
  });
  await test('delayed report resolves explicit merged ID to canonical group, with canonical rate and unchanged unit', async () => {
    reportFetch(); scrolls.length = 0; focuses.length = 0;
    const p = harness('ProfitabilityTab', { userProfile: { id: 'reader' }, costGroupTarget: target });
    await p.settle(); assert.equal(scrolls.length, 0); assert.doesNotMatch(p.text(), /unavailable/);
    assert.equal(requests.length, 1); assert.equal(requests[0].date_from, target.from); assert.equal(requests[0].date_to, target.to);
    reply(report()); await p.settle();
    assert.deepEqual(scrolls, ['pl-group-older-af2c'], p.text().slice(0, 1600)); assert.deepEqual(focuses, scrolls);
    assert.match(p.text(), /This mapping uses the shared AF2C cost group/); assert.match(p.text(), /Nextrade product: AF2C \(lb\)/);
    assert.doesNotMatch(p.text(), /newer-af2c|older-af2c/);
    const rate = p.find(n => n.props['aria-label'] === 'Product cost rate for AF2C');
    assert.equal(rate.props.value, '0.25'); assert.equal(rate.props.disabled, false);
    assert.match(p.text(), /No supplier bill descriptions linked/); assert.doesNotMatch(p.text(), /nothing linked.*MISSING/);
    assert.equal(requests.length, 1, 'Navigation never saves a cost or unit');
    rate.props.onChange({ target: { value: '0.30' } });
    const group = p.find(n => n.props.id === 'pl-group-older-af2c');
    const rateParent = nodes(group).find(n => n.type === 'div' && React.Children.toArray(n.props.children).some(c => c?.props?.['aria-label'] === 'Product cost rate for AF2C'));
    nodes(rateParent).find(n => typeof n.type === 'function' && words(n) === 'save').props.onClick();
    await p.settle(); assert.deepEqual(requests.at(-1), { user_id: 'reader', action: 'set_manual_cost', level: 'group', group_id: 'older-af2c', cost_unit: 'lb', cost_per_lb: '0.30', commission_per_lb: 0 });
    reply({ ok: false, error: 'Synthetic save stopped' }); await p.settle(); p.unmount();
  });
  await test('canonical edited rate is the same rate the NextTrade pipeline consumes', () => {
    const invoice = { id: 'nt-test', company_id: 'NEXTRADE_BOOKS', source_business_id: 'ab963999-2347-4d70-9c92-1795c39c6f21', source_key: 'wave:invoice:nt-test', revision: 1,
      included: true, currency: 'USD', invoice_date: '2026-07-10', subtotal: 20, tax: 0, total: 20, status: 'POSTED',
      line_items: [{ product_code: 'AF2C', description: 'AF2C original', unit: 'lb', quantity: 10, unit_price: 2, amount: 20, line_kind: 'product' }] };
    const costs = buildNexttradeProductCosts([invoice], structuredClone(setup), [], { nexttradeMappings: [{ product_code: 'AF2C', unit: 'lb', group_id: target.groupId, revision: 1 }] });
    assert.equal(costs[0].cost_cents, 250);
  });
  for (const success of [true, false]) {
    await test(success ? 'confirmed component cost save emits once; inactive report stays stale until manual Refresh'
      : 'rejected component cost save emits nothing and leaves the retained report current', async () => {
      reportFetch();
      const events = [], cashRequests = [], snapshots = [];
      const listener = event => events.push(event);
      window.addEventListener(KTC_EXPENSES_CHANGED, listener);
      const cash = harness('ProfitabilityCashFlowTab', { userProfile: { id: 'reader' }, active: true }, {
        '../lib/hub-fetch': { hubFetch: async (url, options) => {
          assert.equal(url, '/api/accounting/profitability-cash-flow');
          const body = JSON.parse(options.body); cashRequests.push(body);
          const snapshot = { schemaVersion: 1, revision: 'synthetic-' + cashRequests.length,
            scope: { from: body.date_from, to: body.date_to, currency: 'USD' },
            profitability: { totals: { nexttrade_product_cost_cents: cashRequests.length === 1 ? 250 : 300 }, rows: [] },
            cash: { totals: {}, rows: [] }, monthly: [] };
          snapshots.push(snapshot);
          return { ok: true, json: async () => ({ ok: true, report: snapshot }) };
        } },
      });
      let p;
      try {
        await cash.settle(); assert.equal(cashRequests.length, 0, 'Mount must not fetch');
        cash.find(n => n.props['aria-label'] === 'Refresh report').props.onClick();
        await cash.settle(); assert.equal(cashRequests.length, 1);
        assert.doesNotMatch(cash.text(), /Source records changed/);
        cash.props({ active: false });
        p = harness('ProfitabilityTab', { userProfile: { id: 'reader' }, costGroupTarget: target });
        await p.settle(); reply(report()); await p.settle();
        assert.equal(events.length, 0, 'Loading cost setup must not invalidate reports');
        p.find(n => n.props['aria-label'] === 'Product cost rate for AF2C').props.onChange({ target: { value: '0.30' } });
        const group = p.find(n => n.props.id === 'pl-group-older-af2c');
        const rateParent = nodes(group).find(n => n.type === 'div'
          && React.Children.toArray(n.props.children).some(c => c?.props?.['aria-label'] === 'Product cost rate for AF2C'));
        nodes(rateParent).find(n => typeof n.type === 'function' && words(n) === 'save').props.onClick();
        await p.settle();
        assert.deepEqual(requests.at(-1), { user_id: 'reader', action: 'set_manual_cost', level: 'group',
          group_id: 'older-af2c', cost_unit: 'lb', cost_per_lb: '0.30', commission_per_lb: 0 });
        assert.equal(events.length, 0, 'Pending save must not invalidate reports');
        reply(success ? { ok: true } : { ok: false, error: 'Synthetic save rejected' });
        await p.settle(); await cash.settle();
        assert.equal(events.length, success ? 1 : 0);
        assert.equal(requests.length, success ? 3 : 2, 'Only a confirmed save reloads cost setup');
        if (success) {
          assert.equal(requests.at(-1).action, 'report');
          const updated = report(); updated.group_costs[0].cost_per_lb = 0.30;
          reply(updated); await p.settle();
        }
        assert.equal(p.find(n => n.props['aria-label'] === 'Product cost rate for AF2C').props.value, success ? '0.3' : '0.30',
          success ? 'Confirmed cost setup shows the saved rate' : 'Rejected save retains the draft');
        assert.equal(cashRequests.length, 1, 'Saving while the report is inactive must not fetch it');
        const retained = cash.child('ProfitabilityExpenseSelection');
        assert.equal(retained.props.report, snapshots[0], 'Retain the exact pre-save report snapshot');
        assert.equal(retained.props.stale, success);
        assert.equal(retained.props.externalStale, success);
        p.unmount(); p = null;
        cash.props({ active: true }); await cash.settle();
        assert.equal(cashRequests.length, 1, 'Returning from cost setup must not fetch');
        assert.equal(/Source records changed/.test(cash.text()), success);
        assert.equal(cash.child('ProfitabilityExpenseSelection').props.report, snapshots[0]);
        if (success) {
          cash.find(n => n.props['aria-label'] === 'Refresh report').props.onClick();
          await cash.settle();
          assert.equal(cashRequests.length, 2, 'Explicit Refresh fetches exactly once');
          assert.equal(cash.child('ProfitabilityExpenseSelection').props.report, snapshots[1]);
          assert.equal(cash.child('ProfitabilityExpenseSelection').props.stale, false);
          assert.equal(cash.child('ProfitabilityExpenseSelection').props.externalStale, false);
          assert.doesNotMatch(cash.text(), /Source records changed/);
        }
        assert.equal(events.length, success ? 1 : 0, 'Reloading or returning must not emit another save event');
      } finally {
        p?.unmount(); cash.unmount(); window.removeEventListener(KTC_EXPENSES_CHANGED, listener);
      }
      assert.equal(windowListeners.get(KTC_EXPENSES_CHANGED).size, 0, 'Component listeners are cleaned up');
    });
  }
  await test('exact group wins, repeated jumps refocus once, read-only server permission still disables cost edits', async () => {
    reportFetch(); scrolls.length = 0;
    const p = harness('ProfitabilityTab', { userProfile: { id: 'reader' }, costGroupTarget: { ...target, groupId: 'older-af2c' } });
    await p.settle(); reply(report(false)); await p.settle();
    assert.deepEqual(scrolls, ['pl-group-older-af2c']); assert.doesNotMatch(p.text(), /This mapping uses the shared/);
    assert.equal(p.find(n => n.props['aria-label'] === 'Product cost rate for AF2C').props.disabled, true);
    p.props({ costGroupTarget: { ...target, groupId: 'older-af2c' } }); await p.settle();
    assert.deepEqual(scrolls, ['pl-group-older-af2c', 'pl-group-older-af2c']);
    assert.equal(requests.length, 1); p.unmount();
  });
  await test('missing and ambiguous aliases fail explicitly without name fallback', async () => {
    reportFetch(); scrolls.length = 0;
    const p = harness('ProfitabilityTab', { costGroupTarget: { ...target, groupId: 'missing' } });
    await p.settle(); const data = report();
    data.groups.find(g => g.id === 'unrelated').merged_group_ids = ['newer-af2c'];
    reply(data); await p.settle();
    assert.match(words(p.find(n => n.props.role === 'alert')), /cost group for AF2C is unavailable/); assert.equal(scrolls.length, 0);
    p.props({ costGroupTarget: target }); await p.settle();
    assert.match(words(p.find(n => n.props.role === 'alert')), /No alternative group was opened/); assert.equal(scrolls.length, 0); p.unmount();
  });
  await test('failed async load reports a target error and never focuses another group', async () => {
    reportFetch(); scrolls.length = 0;
    const p = harness('ProfitabilityTab', { costGroupTarget: target }); await p.settle();
    reply({ ok: false, error: 'Access denied' }); await p.settle();
    assert.match(words(p.find(n => n.props.role === 'alert')), /could not be loaded.*Access denied/); assert.equal(scrolls.length, 0); p.unmount();
  });
  console.log(`\n${passed} passed; component navigation, hooks, and canonical cost pipeline. No live writes.`);
}
main().catch(error => { console.error(error); process.exitCode = 1; });

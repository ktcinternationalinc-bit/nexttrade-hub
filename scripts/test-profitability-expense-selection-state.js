// Node-only state/handler regression: no browser, network, credentials or database.
// Run: node scripts/test-profitability-expense-selection-state.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const babel = require('next/dist/compiled/babel/core');
const parser = require('@babel/parser');
const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const compile = name => babel.transformSync(read(name), { babelrc: false, configFile: false,
  presets: [require('next/dist/compiled/babel/preset-react')],
  plugins: [require('next/dist/compiled/babel/plugin-transform-modules-commonjs')] }).code;
const componentCode = compile('src/components/ProfitabilityExpenseSelection.jsx');
const helpers = {}, drilldown = {};
new Function('exports', compile('src/lib/profitability-report-selections.js'))(helpers);
new Function('exports', compile('src/lib/profitability-cash-drilldown.js'))(drilldown);
const { selectionScopeKey, reportSelectionMetadata } = helpers;
const reviewUi = {};
new Function('require', 'exports', componentCode)(name => {
  if (name === 'react') return React;
  if (name.endsWith('.module.css')) return {};
  if (name === '../lib/profitability-report-selections') return helpers;
  if (name === '../lib/profitability-cash-drilldown') return drilldown;
  if (name === '../lib/hub-fetch') return { hubFetch: () => assert.fail('Rendering must not fetch') };
  throw new Error('Unexpected rendering dependency: ' + name);
}, reviewUi);

const parentSource = read('src/components/ProfitabilityCashFlowTab.jsx');
const parentNodes = [];
function visit(node) {
  if (!node || typeof node !== 'object') return;
  if (typeof node.type === 'string') parentNodes.push(node);
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value.type === 'string') visit(value);
  }
}
visit(parser.parse(parentSource, { sourceType: 'module', plugins: ['jsx'] }));
const code = node => { assert(node, 'Expected real parent source node'); return parentSource.slice(node.start, node.end); };
const sourceDeclarations = ['formatCents', 'words', 'list', 'MetricValue', 'SourceRows'].map(name => code(parentNodes.find(node => node.type === 'FunctionDeclaration' && node.id.name === name))).join('\n');
const sourceRenderCode = babel.transformSync(sourceDeclarations, { babelrc: false, configFile: false,
  presets: [require('next/dist/compiled/babel/preset-react')] }).code;
const sourceUi = new Function('React', 'styles', 'sourceLabel', 'categoryTarget', 'FileText', 'Pencil', 'reviewSourceAmounts', 'reviewTreatment',
  sourceRenderCode + '\nreturn { SourceRows, MetricValue, formatCents };')(React, {}, drilldown.sourceLabel, drilldown.categoryTarget,
  require('lucide-react').FileText, require('lucide-react').Pencil, reviewUi.reviewSourceAmounts, reviewUi.reviewTreatment);
const markup = (component, props) => renderToStaticMarkup(React.createElement(component, props));

function parentBridge() {
  const state = { reports: { cached: { refresh: 5, report: { totals: { amount: 123 } } } }, stale: false, externalStale: false, notifications: [] };
  const ownSelectionEvent = { current: false }, sourceRevision = { current: 0 }, categorySourceRevision = { current: 0 };
  const listener = parentNodes.find(node => node.type === 'VariableDeclarator' && node.id.name === 'changed');
  const callback = parentNodes.find(node => node.type === 'FunctionDeclaration' && node.id.name === 'selectionChanged');
  let bridge;
  const notify = date => { state.notifications.push(date); bridge.externalChange(); };
  const forbidden = () => assert.fail('Selection invalidation must not fetch or trigger report refresh');
  bridge = new Function('ownSelectionEvent', 'sourceRevision', 'setSelectionExternalStale', 'setSourceChanged', 'setResults',
    'notifyKtcExpensesChanged', 'setRefresh', 'hubFetch', 'categorySourceRevision', 'setCategoryRevision',
    `const changed = ${code(listener.init)}; ${code(callback)}; return { onChanged: selectionChanged, externalChange: changed };`)(
    ownSelectionEvent, sourceRevision, value => { state.externalStale = value; }, value => { state.stale = value; },
    update => { state.reports = update(state.reports); }, notify, forbidden, forbidden, categorySourceRevision,
    value => { state.categoryRevision = value; });
  return { ...bridge, state, sourceRevision };
}

// Minimal hook scheduler for the actual component. Elements/handlers are real React
// elements; this deliberately does not claim DOM, disclosure or browser coverage.
function hookHarness(fetch, initialProps) {
  const slots = [];
  let cursor = 0, dirty = true, effects = [], tree, props = initialProps, alive = true;
  const same = (left, right) => left && right && left.length === right.length && left.every((value, i) => Object.is(value, right[i]));
  const hooks = {
    ...React,
    useState(initial) {
      const index = cursor++;
      if (!slots[index]) {
        const slot = { value: typeof initial === 'function' ? initial() : initial };
        slot.set = update => {
          assert(alive, 'No component state update after unmount');
          const next = typeof update === 'function' ? update(slot.value) : update;
          if (!Object.is(next, slot.value)) { slot.value = next; dirty = true; }
        };
        slots[index] = slot;
      }
      return [slots[index].value, slots[index].set];
    },
    useRef(initial) {
      const index = cursor++;
      if (!slots[index]) slots[index] = { current: initial };
      return slots[index];
    },
    useMemo(factory, deps) {
      const index = cursor++;
      if (!slots[index] || !same(slots[index].deps, deps)) slots[index] = { deps, value: factory() };
      return slots[index].value;
    },
    useEffect(effect, deps) {
      const index = cursor++;
      if (!slots[index] || !same(slots[index].deps, deps)) {
        const old = slots[index];
        slots[index] = { deps, cleanup: old?.cleanup, effect: true };
        effects.push(() => { old?.cleanup?.(); slots[index].cleanup = effect(); });
      }
    },
  };
  const exports = {};
  new Function('require', 'exports', componentCode)(name => {
    if (name === 'react') return hooks;
    if (name === '../lib/hub-fetch') return { hubFetch: fetch };
    if (name === '../lib/profitability-report-selections') return helpers;
    if (name === '../lib/profitability-cash-drilldown') return drilldown;
    if (name.endsWith('.module.css')) return {};
    throw new Error('Unexpected dependency: ' + name);
  }, exports);
  function flush() {
    let count = 0;
    while (dirty) {
      assert(++count < 30, 'Render/effect loop');
      dirty = false; cursor = 0; effects = [];
      tree = exports.default(props);
      for (const effect of effects) effect();
    }
    return tree;
  }
  function nodes(node = flush(), result = []) {
    if (Array.isArray(node)) node.forEach(child => nodes(child, result));
    else if (React.isValidElement(node)) {
      result.push(node);
      if (node.props.children !== undefined) nodes(node.props.children, result);
      // ExpenseGroup exposes its summary selector as a control prop.
      if (node.props.control !== undefined) nodes(node.props.control, result);
    }
    return result;
  }
  function find(label) {
    const matches = nodes().filter(node => node.props['aria-label'] === label);
    assert.equal(matches.length, 1, `Expected one control: ${label}`);
    return matches[0];
  }
  return {
    flush, nodes, find,
    update(next = {}) { props = { ...props, ...next }; dirty = true; flush(); },
    unmount() { for (const slot of slots) if (slot.effect) slot.cleanup?.(); alive = false; },
  };
}

const document = (month, revision, basis = 'profitability', currency = 'USD') => ({ company_id: 'KTC', basis, month, currency, revision, decisions: { categories: {}, items: {} } });
const expense = (id, month, currency = 'USD') => ({ id, month, currency, company: 'KTC', category: 'rent', included: true,
  cents: 10000, management_expense_cents: 10000, selection_eligible: true, account_id: 'operating', account_label: 'Operating checking' });
function fixture(overrides = {}) {
  const docs = [document('2026-10', 3), document('2026-11', 11), document('2026-11', 7, 'cash'), document('2026-11', 20, 'profitability', 'CAD')];
  const stored = new Map(docs.map(doc => [selectionScopeKey(doc), structuredClone(doc)]));
  const rows = [expense('oct-a', '2026-10'), expense('nov-a', '2026-11'), expense('nov-b', '2026-11'), expense('nov-cad', '2026-11', 'CAD')];
  const report = { can_manage_selections: true, selection_preferences: docs,
    ...Object.fromEntries(['profitability', 'cash'].map(basis => [basis, { totals: { amount: 40000 },
      expenseSelectionRows: rows.map(row => ({ ...row, ...reportSelectionMetadata(row, basis, docs) })) }])) };
  report.cash.incomeSelectionRows = [
    { ...expense('receipt-a', '2026-11'), category: 'customer_receipts', cents: 90000, management_income_cents: 12500 },
    { ...expense('receipt-b', '2026-11'), category: 'customer_receipts', cents: 80000, management_income_cents: 2500 },
    { ...expense('receipt-old', '2026-10'), category: 'customer_receipts', management_income_cents: 3000 },
    { ...expense('receipt-nt', '2026-11'), company: 'NextTrade', category: 'customer_receipts', management_income_cents: 4000 },
    { ...expense('receipt-ineligible', '2026-11'), category: 'unverified_receipts', selection_eligible: false, included: false, management_income_cents: null },
  ].map(row => ({ ...row, ...reportSelectionMetadata(row, 'cash', docs) }));
  const bridge = parentBridge(), calls = [], busy = [], published = [], control = { hold: null, failure: '' };
  const onBusyChange = value => { busy.push(value); };
  const fetch = async (url, options) => {
    assert.equal(url, '/api/accounting/profitability-report-selections', 'No report reload or unrelated request');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers['Content-Type'], 'application/json');
    const body = JSON.parse(options.body);
    calls.push(body);
    assert.equal(body.action, 'set');
    assert.equal(body.user_id, 'fixture-user');
    if (control.hold) await control.hold;
    if (control.failure === 'network') throw new Error('Simulated network failure');
    if (control.failure === 'conflict' || control.failure === 'unavailable') return { ok: false, status: control.failure === 'conflict' ? 409 : 503,
      json: async () => ({ ok: false, error: 'Simulated save failure' }) };
    const scope = selectionScopeKey(body), old = stored.get(scope);
    assert.equal(body.revision, old?.revision ?? 0, 'Monthly CAS revision must match only this scope');
    const next = { ...document(body.month, body.revision + 1, body.basis, body.currency), decisions: structuredClone(old?.decisions || { categories: {}, items: {} }) };
    next.decisions[body.kind === 'category' ? 'categories' : 'items'][body.key] = { included: body.included, revision: next.revision };
    stored.set(scope, next);
    const returned = structuredClone(next);
    if (control.failure === 'wrong-month') returned.month = '2026-09';
    if (control.failure === 'unconfirmed') returned.revision--;
    return { ok: true, status: 200, json: async () => ({ ok: true, row: returned }) };
  };
  const props = { report, view: 'profitability', userId: 'fixture-user', stale: false, externalStale: false, busy: false, active: true,
    onBusyChange, onChanged: bridge.onChanged, onSavedDocument: value => published.push(value),
    renderRows: (items, renderControl) => React.createElement('div', {}, items.map(row => React.createElement('div', { key: row.id }, renderControl(row)))),
    ...overrides };
  const h = hookHarness(fetch, props);
  h.flush();
  return { h, props, report, stored, calls, busy, published, control, bridge, onBusyChange,
    async change(label, checked) {
      const value = typeof checked === 'string' ? checked : checked ? 'include' : 'exclude';
      const promise = h.find(label).props.onChange({ target: { value } });
      h.flush(); await promise; h.flush();
    },
  };
}
const item = id => `Include expense ${id}`;
const category = (month, currency = 'USD') => `Include category rent ${month} ${currency}`;
const incomeItem = id => `Include income ${id}`;
const incomeCategory = (month = '2026-11', company = 'KTC') => `Include income category ${company === 'NextTrade' ? 'NextTrade ' : ''}customer_receipts ${month} USD`;
function content(node) {
  if (Array.isArray(node)) return node.map(content).join('');
  if (React.isValidElement(node)) return content(node.props.children);
  return typeof node === 'string' || typeof node === 'number' ? String(node) : '';
}
let passed = 0;
async function test(name, run) { await run(); passed++; console.log('PASS ' + name); }

(async () => {
  await test('Real source amount formatter preserves zero, unknowns, refunds, and explicit engine contributions', () => {
    const amount = reviewUi.reviewSourceAmounts;
    assert.deepEqual(amount({ included: true, source_amount_cents: 0, original_expense_cents: 999, cents: 999, report_contribution_cents: 0 }, 'profitability'), { original: 0, counted: 0 });
    assert.deepEqual(amount({ included: true, source_amount_cents: null, cents: 999, report_contribution_cents: null }, 'profitability'), { original: null, counted: null });
    assert.deepEqual(amount({ included: true, cents: -120, signed_cents: 120 }, 'profitability'), { original: -120, counted: -120 });
    assert.deepEqual(amount({ included: false, cents: 10000 }, 'profitability'), { original: 10000, counted: 0 });
    assert.equal(amount({ cents: 10000 }, 'profitability').counted, null, 'Absent inclusion is not assumed counted or zero');
    assert.equal(amount({ included: true, cents: 10000, management_expense_cents: 6000 }, 'cash').counted, 6000);
    assert.equal(amount({ included: true, cents: 10000, management_income_cents: 7000 }, 'cash', 'income').counted, 7000);
  });
  await test('Real group summary distinguishes counted, duplicate, user-excluded, order-cost and review rows without silent zeros', () => {
    const base = { company: 'KTC', currency: 'USD', category: 'rent' };
    const rows = [
      { ...base, included: true, source_amount_cents: 0, cents: 0, report_contribution_cents: 0, unvalidated_bill: true },
      { ...base, included: true, source_amount_cents: null, cents: null, report_contribution_cents: null, unvalidated_bill: true },
      { ...base, included: true, source_amount_cents: 2500, cents: 2500, report_contribution_cents: 2500, unvalidated_bill: true },
      { ...base, included: false, source_amount_cents: 1000, report_contribution_cents: 0, report_excluded: true },
      { ...base, included: false, source_amount_cents: 1000, report_contribution_cents: 0, source_treatment: 'already_ktc' },
      { ...base, included: false, source_amount_cents: 1000, report_contribution_cents: 0, source_treatment: 'already_order_cost' },
      { ...base, included: false, source_amount_cents: null, report_contribution_cents: 0, source_treatment: 'review' },
    ];
    const html = markup(reviewUi.ReviewGroupSummary, { rows, company: 'KTC', currency: 'USD', view: 'profitability' });
    for (const text of ['Original source amounts (before overlap adjustments): Not available (known subtotal $55.00; 2 unknown)',
      'KTC counted in loaded report: Not available (known subtotal $25.00; 1 unknown)', 'Includes 3 unvalidated bills',
      'Counted provisionally: Not available (known subtotal $25.00; 1 unknown)', 'User excluded: 1', 'Duplicate source / KTC covered: 1', 'Order-cost overlap: 1', 'Requires review: 1']) assert(html.includes(text), text);
    const nt = markup(reviewUi.ReviewGroupSummary, { rows: [{ included: true, cents: 2000, source_amount_cents: 10000,
      report_contribution_cents: 2000, ktc_covered_cents: 7000, nexttrade_product_cost_consumed_cents: 1000 }], company: 'NextTrade', currency: 'USD', view: 'profitability' });
    for (const text of ['$100.00', 'Incremental Nextrade counted in loaded report: $20.00', 'KTC-covered source portion: $70.00', 'Allocated to Nextrade product costs: $10.00']) assert(nt.includes(text), text);
    const zero = markup(reviewUi.ReviewGroupSummary, { rows: [rows[0]], company: 'KTC', currency: 'USD', view: 'profitability' });
    assert(zero.includes('Includes 1 unvalidated bills / Counted provisionally: $0.00'));
  });
  await test('Real source table retains notes, bill evidence, source details and original/countable amounts', () => {
    const rows = [
      { id: 'bill1', sourceId: 'bill1', sourceType: 'vendor_bill', company: 'KTC', currency: 'USD', date: '2026-11-10',
        ref: 'B-1001', bill_id: 'bill1', included: true, cents: 9000, source_amount_cents: 10000, signed_cents: -9000,
        report_contribution_cents: 7000, unvalidated_bill: true, review_note: 'Unvalidated bill; amount is provisional until reviewed',
        source_treatment_reason: 'KTC expense preferred over the exact linked NextTrade bill/source', category: 'rent' },
      { id: 'order1', sourceType: 'vendor_bill', company: 'KTC', currency: 'USD', bill_id: 'bill2', included: false, cents: 20000,
        source_amount_cents: 20000, report_contribution_cents: 0, category: 'freight', reason: 'Already included in order costs; $0 added to operating expenses here.',
        order_cost_references: [{ invoice: 'INV-199', release: '1002-30', customer: 'Customer A', allocated_cents: 20000 }] },
      { id: 'bank1', sourceType: 'bank_expense', bank_id: 'bank-source-1', company: 'KTC', currency: 'USD', included: true,
        source_amount_cents: null, cents: null, report_contribution_cents: null, account_id: 'a1', account_label: 'Operating checking - 4821', category: 'rent' },
    ];
    const props = { rows, context: 'profitability', canBill: true, canInvoice: false, editPermissions: {}, onOpen() {} };
    const html = markup(sourceUi.SourceRows, props);
    for (const text of ['Original source amount', 'Counted in loaded report', '$100.00', '$70.00', 'Not available',
      'Unvalidated bill; amount is provisional until reviewed', 'Included provisionally / unvalidated bill',
      'KTC expense preferred', 'Order-cost overlap', 'INV-199', '1002-30', 'Customer A', 'Allocated: $200.00',
      'Added to operating expenses here: $0.00', 'Operating checking - 4821', 'Bank record: bank-source-1']) assert(html.includes(text), text);
    assert.equal((html.match(/<summary>Source details[^<]*<\/summary>/g) || []).length, rows.length, 'Every source row has an evidence disclosure');
    assert.equal((html.match(/title="Open bill evidence:/g) || []).length, 2);
    assert(!markup(sourceUi.SourceRows, { ...props, canBill: false }).includes('title="Open bill evidence:'), 'Existing bill permission still applies');
    const unknown = markup(sourceUi.SourceRows, { ...props, rows: [rows[2]] });
    assert(!unknown.includes('$0.00'), 'Unknown included source never appears as zero');
  });
  await test('Real metric renders included Nextrade sales and known costs beside the cost gap, not zero profit', () => {
    const totals = { nexttrade_sales_cents: 10000, nexttrade_order_profit_cents: null, known_nexttrade_order_profit_cents: 0,
      nexttrade_product_cost_cents: null, known_nexttrade_product_cost_cents: 0 };
    const html = markup(sourceUi.MetricValue, { totals, metric: 'nexttrade_order_profit_cents', currency: 'USD' });
    for (const text of ['Not available', 'Nextrade sales included: $100.00', 'Known Nextrade product costs: $0.00', 'Cost gap: incomplete evidence; total profit unavailable.']) assert(html.includes(text), text);
    assert(!html.includes('Known subtotal: $0.00'));
    const zero = markup(sourceUi.MetricValue, { totals: { ...totals, nexttrade_product_cost_cents: 10000, nexttrade_order_profit_cents: 0 }, metric: 'nexttrade_order_profit_cents', currency: 'USD' });
    assert(zero.includes('<span>$0.00</span>')); assert(!zero.includes('Cost gap'));
    const hidden = markup(sourceUi.MetricValue, { totals: { ...totals, known_nexttrade_product_cost_cents: null }, metric: 'nexttrade_order_profit_cents', currency: 'USD' });
    assert(!hidden.includes('Known Nextrade product costs: $0.00'), 'Restricted known costs are not replaced with zero');
  });
  await test('Legacy missing NT metrics cannot display June KTC-only totals as combined results', () => {
    const totals = { total_sales_cents: 44106928, nexttrade_sales_cents: 4006452,
      shipment_cost_cents: 25546611, shipment_profit_cents: 14553865, operating_result_cents: 14553865,
      known_shipment_profit_cents: 14553865 };
    for (const metric of ['nexttrade_product_cost_cents', 'nexttrade_order_profit_cents', 'shipment_cost_cents', 'shipment_profit_cents', 'operating_result_cents']) {
      const html = markup(sourceUi.MetricValue, { totals, metric, currency: 'USD' });
      assert(html.startsWith('<span>Not available</span>'), `${metric} must not certify a KTC-only total`);
      assert(html.includes('Nextrade sales included: $40,064.52'));
      assert(html.includes('Nextrade cost totals were not supplied by this report.'));
      assert(!html.includes('Not supplied / restricted'));
      assert(!html.includes('Known Nextrade product costs: $0.00'));
      if (metric === 'shipment_profit_cents') assert(html.includes('Known subtotal: $145,538.65'));
    }
    const sales = markup(sourceUi.MetricValue, { totals, metric: 'total_sales_cents', currency: 'USD' });
    assert(sales.startsWith('<span>$441,069.28</span>'));
    const off = markup(sourceUi.MetricValue, { totals: { ...totals, nexttrade_sales_cents: 0 }, metric: 'shipment_profit_cents', currency: 'USD' });
    assert(off.startsWith('<span>$145,538.65</span>'), 'NT-off KTC profit remains available');
    const knownZero = markup(sourceUi.MetricValue, { totals: { ...totals, nexttrade_product_cost_cents: 4006452, nexttrade_order_profit_cents: 0 }, metric: 'nexttrade_order_profit_cents', currency: 'USD' });
    assert(knownZero.startsWith('<span>$0.00</span>'), 'Verified zero profit remains zero');
  });
  await test('Existing unvalidated bill banner still renders the supplied subtotal, count and review action', () => {
    const banner = parentNodes.find(node => node.type === 'JSXElement' && node.children.some(child => child.type === 'JSXText' && child.value.includes('Includes unvalidated bills:')));
    const compiled = babel.transformSync(`const banner = (${code(banner)});`, { babelrc: false, configFile: false, presets: [require('next/dist/compiled/babel/preset-react')] }).code;
    const element = new Function('React', 'styles', 'section', 'currency', 'formatCents', 'openMetric', compiled + '\nreturn banner;')(
      React, {}, { totals: { unvalidated_expense_cents: 12345, unvalidated_expense_count: 2 } }, 'USD', sourceUi.formatCents, () => {});
    const html = renderToStaticMarkup(element);
    for (const text of ['Includes unvalidated bills: $123.45 across 2 bills', 'included provisionally, not confirmed', 'Review included expenses']) assert(html.includes(text), text);
  });
  await test('Eligible selections default to Include while explicit saved exclusions remain authoritative', () => {
    const f = fixture();
    const fresh = { ...f.report, selection_preferences: [], profitability: { ...f.report.profitability,
      expenseSelectionRows: [{ ...expense('default', '2026-11'), report_selected: undefined }, { ...expense('excluded', '2026-11'), report_selected: false }] } };
    f.h.update({ report: fresh });
    assert.equal(f.h.find(item('default')).props.value, 'default');
    assert.equal(f.h.find(item('excluded')).props.value, 'default');
    f.h.unmount();
  });
  await test('Category review keeps undated/restricted records visible and sorts paired KTC/Nextrade sources together', () => {
    const f = fixture();
    f.h.update({ report: { ...f.report, profitability: { ...f.report.profitability, expenseSelectionRows: [
      { ...expense('nt', '2026-11'), company: 'NextTrade' },
      { ...expense('undated', null), selection_eligible: false, included: false, reason: 'Expense date missing' },
      expense('ktc', '2026-11'),
    ] } } });
    assert.equal(f.h.find(item('undated')).props.disabled, true);
    const groups = f.h.nodes().filter(node => node.props.control && node.props.title).map(node => content(node.props.title));
    assert(groups[1].startsWith('KTC / 2026-11 / Rent'));
    assert(groups[2].startsWith('NextTrade / 2026-11 / Rent'));
    assert.equal(f.calls.length, 0); f.h.unmount();
  });
  await test('Use default clears one saved expense override through the real handler', async () => {
    const f = fixture();
    await f.change(item('nov-a'), false);
    await f.change(item('nov-b'), false);
    await f.change(item('nov-a'), 'default');
    assert.equal(f.calls.at(-1).key, 'default:nov-a');
    assert.equal(f.h.find(item('nov-a')).props.value, 'default');
    assert.equal(f.h.find(item('nov-b')).props.value, 'exclude');
    f.h.unmount();
  });
  await test('Individual and category controls expose explicit Include/Exclude selects and disabled Mixed option', () => {
    const f = fixture();
    for (const [label, values] of [[item('nov-a'), ['default', 'include', 'exclude']], [category('2026-11'), ['include', 'exclude', 'mixed']]]) {
      const select = f.h.find(label);
      assert.equal(select.type, 'select');
      const options = React.Children.toArray(select.props.children);
      assert.deepEqual(options.map(option => option.props.value), values);
      assert(options.find(option => option.props.value === 'include').props.children.startsWith('Include'));
      assert(options.find(option => option.props.value === 'exclude').props.children.startsWith('Exclude'));
      if (values.includes('mixed')) assert.equal(options[2].props.disabled, true);
    }
    assert.equal(f.calls.length, 0); f.h.unmount();
  });
  await test('Income mode reads only income rows, uses income amounts/labels, and keeps source eligibility guards', async () => {
    const f = fixture({ kind: 'income', view: 'cash' });
    assert.equal(f.h.find('Income review').type, 'section');
    assert(content(f.h.flush()).includes('KTC and Nextrade income review'));
    for (const label of ['Income company', 'Income month', 'Income grouping']) assert.equal(f.h.find(label).type, 'select');
    assert(!f.h.nodes().some(node => /^Include expense /.test(node.props['aria-label'])));
    const group = f.h.nodes().find(node => node.props.control && content(node.props.title).includes('KTC / 2026-11 / Customer receipts'));
    assert(group, 'Income category group is present');
    assert(renderToStaticMarkup(group.props.title).includes('$150.00'), 'Summary uses management_income_cents, not source cents or expense amount');
    assert.equal(f.h.find(incomeItem('receipt-ineligible')).props.disabled, true);
    await f.change(incomeCategory(), false);
    assert.equal(f.calls[0].kind, 'category');
    assert.equal(f.calls[0].basis, 'cash');
    assert.equal(f.calls[0].month, '2026-11');
    assert.equal(f.calls[0].revision, 7);
    assert.equal(f.h.find(incomeItem('receipt-a')).props.value, 'exclude');
    await f.change(incomeItem('receipt-a'), true);
    assert.equal(f.h.find(incomeCategory()).props.value, 'mixed');
    await f.change(incomeItem('receipt-old'), false);
    assert.equal(f.calls.at(-1).month, '2026-10');
    assert.equal(f.calls.at(-1).revision, 0);
    await f.change(incomeItem('receipt-nt'), false);
    assert.equal(f.calls.at(-1).key, helpers.reportSelectionKeys(f.report.cash.incomeSelectionRows[3]).id);
    assert.equal(f.published.length, 4, 'Income publishes the same validated shared documents');
    f.h.find('Income grouping').props.onChange({ target: { value: 'account' } }); f.h.flush();
    assert(!f.h.nodes().some(node => /^Include income category/.test(node.props['aria-label'])));
    assert.equal(f.calls.length, 4, 'Grouping does not fetch');
    f.h.unmount();
    const empty = fixture({ kind: 'income', view: 'profitability' });
    assert(content(empty.h.flush()).includes('No income review records returned for this scope.'));
    assert.equal(empty.calls.length, 0); empty.h.unmount();
  });
  await test('Separate income/expense instances alternate the same monthly document without stale revision reuse', async () => {
    const expenseEditor = fixture({ view: 'cash' }), incomeEditor = fixture({ kind: 'income', view: 'cash' });
    const editors = [expenseEditor, incomeEditor];
    const published = [];
    const publish = doc => {
      published.push(doc);
      for (const editor of editors) {
        editor.stored.set(selectionScopeKey(doc), structuredClone(doc));
        const preferences = [...helpers.indexReportSelections([...editor.report.selection_preferences, ...published]).values()];
        editor.h.update({ report: { ...editor.report, selection_preferences: preferences } });
      }
    };
    for (const editor of editors) editor.h.update({ onSavedDocument: publish });
    await expenseEditor.change(item('nov-a'), false);
    await incomeEditor.change(incomeItem('receipt-a'), false);
    await expenseEditor.change(item('nov-b'), false);
    await incomeEditor.change(incomeCategory(), true);
    assert.deepEqual(published.map(doc => doc.revision), [8, 9, 10, 11]);
    assert.deepEqual(expenseEditor.calls.map(call => call.revision), [7, 9]);
    assert.deepEqual(incomeEditor.calls.map(call => call.revision), [8, 10]);
    assert.equal(expenseEditor.h.find(item('nov-a')).props.value, 'exclude');
    assert.equal(incomeEditor.h.find(incomeItem('receipt-a')).props.value, 'include');
    incomeEditor.h.update({ report: incomeEditor.report });
    await incomeEditor.change(incomeItem('receipt-b'), false);
    assert.equal(incomeEditor.calls.at(-1).revision, 11, 'New local document survives an older report prop');
    for (const editor of editors) {
      assert.equal(editor.report.cash.totals.amount, 40000);
      assert.equal(editor.bridge.state.reports.cached.refresh, -1);
      editor.h.unmount();
    }
  });
  await test('Income stale/read-only/shared-busy guards prevent writes', async () => {
    for (const props of [{ stale: true }, { externalStale: true }, { busy: true }, { active: false }]) {
      const f = fixture({ kind: 'income', view: 'cash', ...props });
      assert.equal(f.h.find(incomeItem('receipt-a')).props.disabled, true);
      await f.change(incomeItem('receipt-a'), false);
      assert.equal(f.calls.length, 0); f.h.unmount();
    }
    const f = fixture({ kind: 'income', view: 'cash' });
    f.h.update({ report: { ...f.report, can_manage_selections: false } });
    assert.equal(f.h.find(incomeCategory()).props.disabled, true);
    await f.change(incomeCategory(), false);
    assert.equal(f.calls.length, 0); f.h.unmount();
  });
  await test('All-month item/category saves use scope.month and isolate monthly document revisions', async () => {
    const f = fixture(), snapshot = JSON.stringify(f.report);
    assert.equal(f.h.find('Selection month').props.value, '');
    assert.equal(f.h.find(item('nov-a')).props.disabled, false);
    await f.change(item('nov-a'), false);
    await f.change(item('oct-a'), false);
    await f.change(item('nov-b'), false);
    await f.change(category('2026-11'), true);
    await f.change(item('nov-a'), false);
    assert.deepEqual(f.calls.map(({ month, revision, kind, key }) => [month, revision, kind, key]), [
      ['2026-11', 11, 'item', 'nov-a'], ['2026-10', 3, 'item', 'oct-a'], ['2026-11', 12, 'item', 'nov-b'],
      ['2026-11', 13, 'category', 'rent'], ['2026-11', 14, 'item', 'nov-a'],
    ]);
    assert.equal(f.h.find(item('nov-a')).props.value, 'exclude');
    assert.equal(f.h.find(item('nov-b')).props.value, 'exclude', 'Later category preserves the older item override');
    assert.equal(f.h.find(item('oct-a')).props.value, 'exclude', 'November category cannot override October');
    assert.equal(f.h.find(category('2026-11')).props.value, 'exclude');
    assert.equal(f.published.length, 5, 'Every confirmed save publishes its document');
    assert.equal(JSON.stringify(f.report), snapshot, 'Loaded report/totals are not mutated');
    assert.deepEqual(f.bridge.state.notifications, ['2026-11-01', '2026-10-01', '2026-11-01', '2026-11-01', '2026-11-01']);
    assert.equal(f.bridge.state.reports.cached.refresh, -1);
    assert.deepEqual(f.bridge.state.reports.cached.report.totals, { amount: 123 });
    assert.equal(f.bridge.state.externalStale, false);
    f.h.unmount();
  });
  await test('Month/account filters do not fetch; full-period category controls remain month-specific', async () => {
    const f = fixture();
    f.h.find('Selection month').props.onChange({ target: { value: '2026-10' } }); f.h.flush();
    assert(!f.h.nodes().some(node => node.props['aria-label'] === item('nov-a')));
    await f.change(category('2026-10'), false);
    assert.equal(f.calls[0].month, '2026-10');
    f.h.find('Selection month').props.onChange({ target: { value: '' } }); f.h.flush();
    assert.equal(f.h.find(category('2026-11')).props.disabled, false);
    f.h.find('Expense grouping').props.onChange({ target: { value: 'account' } }); f.h.flush();
    assert(!f.h.nodes().some(node => /^Include category/.test(node.props['aria-label'])));
    await f.change(item('nov-a'), false);
    assert.equal(f.calls.length, 2, 'Only explicit selection saves fetch');
    assert.equal(f.calls[1].month, '2026-11');
    f.h.unmount();
  });
  await test('Basis/currency revisions remain independent and untouched months start at revision zero', async () => {
    const f = fixture();
    await f.change(item('nov-a'), false);
    await f.change(item('nov-cad'), false);
    f.h.update({ view: 'cash' });
    await f.change(item('nov-a'), false);
    await f.change(item('oct-a'), false);
    assert.deepEqual(f.calls.map(({ basis, month, currency, revision }) => [basis, month, currency, revision]), [
      ['profitability', '2026-11', 'USD', 11], ['profitability', '2026-11', 'CAD', 20], ['cash', '2026-11', 'USD', 7], ['cash', '2026-10', 'USD', 0],
    ]);
    f.h.unmount();
  });
  await test('Alternating sibling documents merge through the real parent callback; newest local/prop revision wins', async () => {
    const f = fixture();
    const callback = parentNodes.find(node => node.type === 'FunctionDeclaration' && node.id.name === 'selectionDocumentSaved');
    let results = { scope: { report: f.report, successfulAt: 'loaded-at', refresh: 5 } };
    const markers = [], published = [];
    const merge = new Function('setSelectionEdits', 'requestKey', 'result', 'setResults', 'list', `return (${code(callback)});`)(
      value => markers.push(value), 'scope', results.scope, update => { results = update(results); }, value => Array.isArray(value) ? value : []);
    const publish = doc => {
      merge(doc);
      f.h.update({ report: results.scope.report });
    };
    f.h.update({ onSavedDocument: doc => { published.push(doc); publish(doc); } });
    await f.change(item('nov-a'), false);
    assert.equal(published[0].revision, 12);
    const scope = selectionScopeKey(published[0]);
    const sibling = structuredClone(f.stored.get(scope));
    sibling.revision = 13;
    sibling.decisions.categories.rent = { included: false, revision: 13 };
    sibling.decisions.items['sales:invoice:other-editor'] = { included: false, revision: 13 };
    f.stored.set(scope, sibling);
    publish(sibling);
    assert.equal(f.h.find(item('nov-b')).props.value, 'default', 'The row inherits the shared category');
    assert.equal(f.calls.length, 1, 'Shared report prop updates never fetch');
    await f.change(item('nov-a'), true);
    assert.equal(f.calls.at(-1).revision, 13, 'New shared revision overrides stale local revision 12');
    assert.equal(published.at(-1).revision, 14);
    assert.equal(published.at(-1).decisions.items['sales:invoice:other-editor'].included, false, 'Sibling choice survives expense save');
    const latest = results.scope.report;
    f.h.update({ report: f.report });
    assert.equal(f.h.find(item('nov-b')).props.value, 'default', 'The row still inherits the shared category');
    await f.change(item('nov-b'), true);
    assert.equal(f.calls.at(-1).revision, 14, 'New local revision wins over stale props');
    const beforeOldMerge = results;
    publish(sibling);
    assert.equal(results, beforeOldMerge, 'Parent ignores older returned documents');
    assert.equal(results.scope.report.profitability.totals, f.report.profitability.totals, 'Merging choices leaves loaded totals intact');
    assert.equal(latest.profitability.expenseSelectionRows, f.report.profitability.expenseSelectionRows, 'Preference propagation does not replace source rows');
    await f.change(item('oct-a'), false);
    assert.equal(f.calls.at(-1).revision, 3, 'Alternation does not advance another month');
    assert(markers.every(marker => marker === 'scope:loaded-at'));
    assert.deepEqual(f.calls.map(call => call.revision), [11, 13, 14, 3]);
    assert.equal(f.bridge.state.reports.cached.refresh, -1);
    f.h.unmount();
  });
  for (const [name, overrides] of [['stale', { stale: true }], ['external stale', { externalStale: true }], ['busy', { busy: true }], ['inactive', { active: false }]]) {
    await test(name + ' blocks item and category saves, including direct handler calls', async () => {
      const f = fixture(overrides);
      for (const label of [item('nov-a'), category('2026-11')]) {
        assert.equal(f.h.find(label).props.disabled, true);
        await f.change(label, false);
      }
      assert.equal(f.calls.length, 0); assert.equal(f.bridge.state.notifications.length, 0); f.h.unmount();
    });
  }
  for (const missingPreferences of [false, true]) await test('Read-only guard: ' + (missingPreferences ? 'missing preference documents' : 'server denies management'), async () => {
    const f = fixture();
    const report = { ...f.report, ...(missingPreferences ? { selection_preferences: undefined } : { can_manage_selections: false }) };
    f.h.update({ report });
    for (const label of [item('nov-a'), category('2026-11')]) {
      assert.equal(f.h.find(label).props.disabled, true); await f.change(label, false);
    }
    assert.equal(f.calls.length, 0); f.h.unmount();
  });
  await test('Read-only rows retain server include, exclude and inherited choices without preference documents', async () => {
    const f = fixture();
    const rows = f.report.profitability.expenseSelectionRows.map(row => ({ ...row,
      selection_choice: row.id === 'nov-b' ? 'category' : 'item',
      report_selected: row.id !== 'oct-a', report_excluded: row.id === 'oct-a',
    }));
    f.h.update({ report: { ...f.report, can_manage_selections: false, selection_preferences: undefined,
      profitability: { ...f.report.profitability, expenseSelectionRows: rows } } });
    for (const [id, value] of [['oct-a', 'exclude'], ['nov-a', 'include'], ['nov-b', 'default']]) {
      assert.equal(f.h.find(item(id)).props.value, value);
      assert.equal(f.h.find(item(id)).props.disabled, true);
      await f.change(item(id), false);
    }
    assert.equal(f.calls.length, 0); f.h.unmount();
  });
  await test('Own confirmed stale choices allow another save; external invalidation locks further saves', async () => {
    const f = fixture();
    await f.change(item('nov-a'), false);
    f.h.update({ stale: f.bridge.state.stale });
    await f.change(item('nov-a'), true);
    assert.equal(f.h.find(item('nov-a')).props.value, 'include', 'Excluded item can be included again');
    f.bridge.externalChange();
    f.h.update({ externalStale: f.bridge.state.externalStale });
    await f.change(item('oct-a'), false);
    assert.equal(f.calls.length, 2); f.h.unmount();
  });
  for (const failure of ['conflict', 'unavailable', 'network', 'unconfirmed', 'wrong-month']) await test(failure + ' keeps old decision, marks stale, and blocks retry', async () => {
    const f = fixture(); f.control.failure = failure;
    await f.change(item('nov-a'), false);
    assert.equal(f.h.find(item('nov-a')).props.value, 'default');
    assert.equal(f.published.length, 0, 'Failed/unconfirmed saves never publish a document');
    assert.equal(f.h.find(item('nov-a')).props.disabled, true);
    assert(f.h.nodes().some(node => node.props.role === 'alert'));
    assert.equal(f.bridge.state.stale, true);
    await f.change(category('2026-10'), false);
    assert.equal(f.calls.length, 1); f.h.unmount();
  });
  await test('In-flight duplicate guard and stable callback preserve busy across parent rerenders', async () => {
    const f = fixture(); let release;
    f.control.hold = new Promise(resolve => { release = resolve; });
    const handler = f.h.find(item('nov-a')).props.onChange;
    const pending = handler({ target: { value: 'exclude' } });
    await handler({ target: { value: 'exclude' } });
    f.h.flush();
    assert.equal(f.calls.length, 1);
    assert.equal(f.h.find(item('nov-a')).props.value, 'default', 'No optimistic success');
    f.h.update({ busy: true });
    for (let i = 0; i < 3; i++) f.h.update({ onBusyChange: f.onBusyChange });
    assert.deepEqual(f.busy, [true], 'Stable parent callback does not run effect cleanup');
    assert.equal(f.h.find(item('oct-a')).props.disabled, true);
    release(); await pending; f.h.flush();
    assert.deepEqual(f.busy, [true, false]);
    assert.equal(f.h.find(item('nov-a')).props.value, 'exclude');
    assert.equal(f.published.length, 1, 'Shared busy does not cancel the current confirmed save');
    assert.equal(f.h.find(item('nov-a')).props.disabled, true);
    f.h.update({ busy: false });
    assert.equal(f.h.find(item('nov-a')).props.disabled, false);
    f.h.unmount();
  });
  await test('Parent passes a stable React state setter, not an inline busy callback', () => {
    const element = parentNodes.find(node => node.type === 'JSXOpeningElement' && node.name.name === 'ProfitabilityExpenseSelection');
    const expression = element.attributes.find(attr => attr.name?.name === 'onBusyChange')?.value.expression;
    assert.equal(expression?.type, 'Identifier');
    const declaration = parentNodes.find(node => node.type === 'VariableDeclarator' && node.id.type === 'ArrayPattern' && node.id.elements[1]?.name === expression.name);
    assert.equal(declaration?.init.callee.name, 'useState');
  });
  await test('Cleanup audit executes a changing callback during an actual pending save', async () => {
    const f = fixture(); let release;
    f.control.hold = new Promise(resolve => { release = resolve; });
    const pending = f.h.find(item('nov-a')).props.onChange({ target: { value: 'exclude' } }); f.h.flush();
    f.h.update({ onBusyChange: value => f.onBusyChange(value) });
    if (f.busy.at(-1) === false) console.log('REVIEW: changing onBusyChange identity clears parent busy before save completes; current parent setter is stable.');
    else console.log('REVIEW: callback replacement preserves pending busy state.');
    assert.equal(f.h.find(item('nov-a')).props.disabled, true, 'Local saving guard still protects duplicate saves');
    release(); await pending; f.h.flush(); f.h.unmount();
  });
  console.log(`PASS ${passed} expense-selection Node checks; actual component/helpers and parent invalidation callbacks, no browser/network/DB.`);
})().catch(error => { console.error(error); process.exitCode = 1; });

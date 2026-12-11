// Isolated component/browser regression. Run: node scripts/test-profitability-cash-ui.js
// Optional: PLAYWRIGHT_MODULE_PATH, PLAYWRIGHT_EXECUTABLE_PATH, PCF_UI_QA_OUTPUT.
// Serves real component/Hub CSS from an ephemeral localhost server, intercepts all report
// responses, and writes screenshots/CSV/results only to a temporary artifact directory.
// InvoicePeek is stubbed (its authenticated data access belongs to integration QA).
// BillPeek and hubFetch are real. No app route, credentials, database or import is used.
// InboundCostMappingsPanel is a transparent navigation/event stub here; its actual
// component, engine, CSS and API interactions run in test-profitability-inbound-mapping-ui.cjs.
const fs = require('fs');
const path = require('path');
const http = require('http');
const assert = require('assert/strict');
const { createRequire } = require('module');
const repo = path.resolve(__dirname, '..');
const req = createRequire(path.join(repo, 'package.json'));
const babel = req('next/dist/compiled/babel/core');
const output = process.env.PCF_UI_QA_OUTPUT || fs.mkdtempSync(path.join(require('os').tmpdir(), 'profitability-cash-ui-'));
fs.mkdirSync(output, { recursive: true });
function read(file) { return fs.readFileSync(path.join(repo, file), 'utf8'); }
function compile(file) {
  return babel.transformSync(read(file), { babelrc: false, configFile: false, presets: [req('next/dist/compiled/babel/preset-react')], plugins: [req('next/dist/compiled/babel/plugin-transform-modules-commonjs')] }).code;
}
function verifyDrilldowns() {
  const helper = {}, engine = {}, selections = {}, funds = {};
  new Function('exports', compile('src/lib/profitability-report-selections.js'))(selections);
  new Function('exports', compile('src/lib/party-funds.js'))(funds);
  new Function('exports', compile('src/lib/profitability-cash-drilldown.js'))(helper);
  new Function('exports', 'require', compile('src/lib/profitability-cash-flow.js'))(engine, name => {
    if (name === './party-funds') return funds;
    assert.equal(name, './profitability-report-selections'); return selections;
  });
  const { metricDrilldown: drill, categoryTarget, sourceLabel } = helper;
  for (const includeKtc of [false, true]) for (const includeNexttrade of [false, true]) for (const includeNexttradeSales of [false, true]) {
    const settings = { includeKtc, includeNexttrade, includeNexttradeSales };
    const totals = { bank_receipts_cents: 100, internal_remittance_eliminated_cents: includeKtc && includeNexttradeSales ? 80 : 0,
      internal_reimbursement_eliminated_cents: includeKtc && includeNexttrade ? 20 : 0 };
    const cash = { totals, rows: [{ id: 'receipt', company: 'KTC', month: '2026-11', included: true, signed_cents: 100, internal_remittance_cents: 80 },
      { id: 'payment', company: 'KTC', month: '2026-11', included: true, signed_cents: -50, internal_reimbursement_cents: 20 }] };
    const r = { settings, cash, monthly: [{ month: '2026-11', cash: totals }] };
    for (const metric of ['internal_remittance_eliminated_cents', 'internal_reimbursement_eliminated_cents']) for (const month of [null, '2026-11']) {
      const detail = drill(r, 'cash', metric, month);
      assert.equal(detail.subtotal, totals[metric]);
      assert.equal(detail.matches, true);
      assert.equal(detail.rows.length, totals[metric] ? 1 : 0);
      assert.equal(detail.excluded.length, totals[metric] ? 0 : 1);
    }
    assert.equal(drill(r, 'cash', 'bank_receipts_cents').subtotal, 100, 'KTC bank totals remain independent of management toggle');
  }
  const cell = (line, extra = {}) => ({ invoice_id: 'invoice1', line_id: line, release: '1001-267', invoice: 'INV-2026-184', invoice_date: '2026-11-18',
    goods_revenue: 100, transport_revenue: 30, base_cost: 40, commission: 0, inbound_allowance: 0, brokerage: 0, bonded: 0,
    trucking_cost: 10, freight_cost: 0, goods_profit: 60, transport_profit: 20, profit: 80, cost_method: 'release', trucking_kind: 'estimate', ...extra });
  const partial = engine.buildProfitabilityCashFlow({ profitability: { reviewed_costs_only: true, cells: [cell('known'), cell('unknown', { base_cost: null, goods_profit: null, trucking_cost: null, transport_profit: null })] } }, { from: '2026-11-01', to: '2026-11-30' });
  for (const metric of ['goods_profit_cents', 'transport_profit_cents']) for (const month of [null, '2026-11']) {
    const detail = drill(partial, 'profitability', metric, month);
    assert.equal(detail.value, null);
    assert.equal(detail.subtotal, partial.profitability.totals['known_' + metric]);
    assert.equal(detail.matches, true);
    assert(detail.rows.every(row => row.line_id === 'known'));
    assert(detail.unknown.length > 0 && detail.unknown.every(row => row.line_id === 'unknown'));
  }
  const partialCnf = engine.buildProfitabilityCashFlow({ profitability: { reviewed_costs_only: true,
    cells: [cell('known'), cell('unknown', { cnf_shipping_included: true, cnf_shipping_cost: null, goods_profit: null, transport_profit: null, profit: null })],
  } }, { from: '2026-11-01', to: '2026-11-30' });
  assert(partialCnf.profitability.rows.filter(row => row.line_id === 'unknown').every(row => row.profit_component_known === false));
  for (const metric of ['goods_profit_cents', 'transport_profit_cents']) {
    const detail = drill(partialCnf, 'profitability', metric);
    assert.equal(detail.matches, true, 'Explicit unknown margin must override numeric visible costs');
    assert(detail.unknown.length > 0 && detail.unknown.every(row => Number.isFinite(row.contribution_cents)));
    assert(detail.rows.every(row => row.line_id === 'known'));
  }
  const unavailable = drill({ profitability: { totals: {}, rows: partial.profitability.rows } }, 'profitability', 'goods_profit_cents');
  assert.equal(unavailable.subtotal, null);
  assert.equal(unavailable.rows.length, 0);
  const bill = { company: 'KTC', sourceType: 'vendor_bill', currency: 'USD', bill_id: 'bill1', bill_category: 'rent' };
  assert.deepEqual(categoryTarget(bill, { bill: true }), { kind: 'bill', id: 'bill1', current: 'rent' });
  for (const status of ['restricted', 'pending', 'duplicate', 'conflict']) assert.equal(categoryTarget({ ...bill, status }, { bill: true }), null);
  assert.equal(categoryTarget(bill, {}), null);
  const split = { company: 'KTC', sourceType: 'bank_split', currency: 'USD', sourceId: 'split1', bank_id: 'bank1', bank_split_category: null };
  for (const [sourceType, signed_cents] of [['bank_split', 100], ['bank_split', -100], ['bank_expense', -100]]) {
    assert.deepEqual(categoryTarget({ ...split, sourceType, signed_cents }, { bank: true }), { kind: 'bank_split', id: 'split1', bankId: 'bank1', current: null });
  }
  assert.equal(categoryTarget(split, {}), null);
  assert.equal(categoryTarget({ ...split, status: 'conflict' }, { bank: true }), null);
  assert.equal(categoryTarget({ ...split, transfer_group_id: 'paired' }, { bank: true }), null);
  assert.equal(categoryTarget({ ...split, sourceType: 'bank_split_remainder' }, { bank: true }), null);
  assert.equal(sourceLabel('base_cost'), 'Product cost');
  assert.equal(sourceLabel('unknown_category'), 'Unknown category');
  console.log('PASS drilldown units: 8 include combinations, full/month partial product/shipping profit, restricted totals, category guards and labels');
  return partial;
}
function verifyAccountingBillBridge() {
  const source = read('src/components/AccountingTab.jsx');
  const ast = req('@babel/parser').parse(source, { sourceType: 'module', plugins: ['jsx'] });
  const nodes = [];
  function visit(node) {
    if (!node || typeof node !== 'object') return;
    if (typeof node.type === 'string') nodes.push(node);
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value.type === 'string') visit(value);
    }
  }
  visit(ast);
  const code = node => { assert(node, 'Accounting bridge source node is missing'); return source.slice(node.start, node.end); };
  const declaration = name => `var ${code(nodes.find(node => node.type === 'VariableDeclarator' && node.id.name === name))};`;
  const functions = ['goFrom', 'goBack', 'openBillFrom'].map(name => code(nodes.find(node => node.type === 'FunctionDeclaration' && node.id.name === name))).join('\n');
  const component = name => nodes.find(node => node.type === 'JSXOpeningElement' && node.name.name === name);
  const expression = (element, name) => code(element.attributes.find(attr => attr.type === 'JSXAttribute' && attr.name.name === name)?.value?.expression);
  const fields = ['openBillTarget', 'onBackFromBill', 'openedFromLabel', 'backFromBillLabel'];
  const billProps = `{${fields.map(name => `${name}:(${expression(component('BillsTab'), name)})`).join(',')}}`;
  const vm = require('vm');
  const scrolls = [];
  const state = {
    sub: 'profitability_cash_flow', back: null, billTarget: null, props: {},
    window: { scrollY: 321, scrollTo: (x, y) => scrolls.push([x, y]), dispatchEvent() {} },
    CustomEvent: function(type, options) { this.type = type; this.detail = options?.detail; },
    setTimeout: fn => fn(),
  };
  state.setBack = value => { state.back = value; };
  state.setBillTarget = value => { state.billTarget = value; };
  state.setCostGroupTarget = value => { state.costGroupTarget = value; };
  state.setVendorBalancesReturn = value => { state.vendorBalancesReturn = value; };
  state.setSub = value => { state.sub = value; };
  const context = vm.createContext(state);
  vm.runInContext(functions, context);
  const onOpenBill = vm.runInContext(expression(component('ProfitabilityCashFlowTab'), 'onOpenBill'), context);
  const target = { id: 'bill-bridge-test', bill_number: 'B-2641', title: 'Warehouse services' };
  onOpenBill(target);
  assert.equal(state.sub, 'bills');
  assert.equal(state.back.sub, 'profitability_cash_flow');
  assert.equal(state.billTarget.id, target.id);
  assert.equal(typeof state.billTarget.n, 'number');
  const destination = () => vm.runInContext(declaration('feedBill') + declaration('profitabilityBill') + declaration('rtmBill') + declaration('wireVendorBill') + `(${billProps})`, context);
  const props = destination();
  assert.equal(props.openBillTarget, state.billTarget);
  assert.equal(props.onBackFromBill, state.goBack);
  assert.equal(props.openedFromLabel, 'Profitability & Cash Flow');
  assert.equal(props.backFromBillLabel, 'Profitability & Cash Flow');
  props.onBackFromBill();
  assert.equal(state.sub, 'profitability_cash_flow');
  assert.equal(state.back, null);
  assert.equal(state.billTarget, null);
  assert.deepEqual(scrolls.at(-1), [0, 321]);
  state.billTarget = target;
  state.back = { sub: 'waiting' };
  assert.equal(destination().openBillTarget, target);
  state.back = null;
  assert.equal(destination().openBillTarget, null);
  state.props.onReturn = () => {};
  assert.equal(destination().openBillTarget, target);
  assert.equal(destination().onBackFromBill, state.props.onReturn);
  console.log('AccountingTab bill bridge: target, labels, Back restoration, Waiting/work-feed compatibility passed');
  return { functions, declarations: ['feedBill', 'profitabilityBill', 'rtmBill', 'wireVendorBill'].map(declaration).join('\n'), billProps };
}
function verifyMergedReviewInterface() {
  const React = req('react'), { renderToStaticMarkup } = req('react-dom/server');
  const parser = req('@babel/parser');
  function declarations(file) {
    const source = read(file), nodes = [];
    function visit(node) {
      if (!node || typeof node !== 'object') return;
      if (node.type) nodes.push(node);
      Object.values(node).forEach(value => {
        if (Array.isArray(value)) value.forEach(visit);
        else if (value && typeof value.type === 'string') visit(value);
      });
    }
    visit(parser.parse(source, { sourceType: 'module', plugins: ['jsx'] }));
    return { nodes, functionCode: name => {
      const node = nodes.find(node => node.type === 'FunctionDeclaration' && node.id.name === name);
      assert(node, `${name} must survive the merge`); return source.slice(node.start, node.end);
    } };
  }
  const parent = declarations('src/components/ProfitabilityCashFlowTab.jsx');
  const expense = declarations('src/components/ProfitabilityExpenseSelection.jsx');
  const helper = {};
  new Function('exports', compile('src/lib/profitability-cash-drilldown.js'))(helper);
  const code = ['formatCents', 'words', 'list', 'SourceRows', 'MetricValue'].map(parent.functionCode)
    .concat(['reviewSourceAmounts', 'reviewTreatment', 'linkedExpenseEvidence', 'formatAmount'].map(expense.functionCode)).join('\n');
  const transformed = babel.transformSync(code, { babelrc: false, configFile: false, presets: [req('next/dist/compiled/babel/preset-react')] }).code;
  const ui = new Function('React', 'styles', 'categoryTarget', 'sourceLabel', 'FileText', 'Pencil',
    transformed + '\nreturn {SourceRows,MetricValue,linkedExpenseEvidence};')(
    React, {}, helper.categoryTarget, helper.sourceLabel, req('lucide-react').FileText, req('lucide-react').Pencil);
  const ktc = { id: 'ktc-bill', company: 'KTC', bill_id: 'bill-1', sourceId: 'bill-1', sourceType: 'vendor_bill',
    category: 'rent', currency: 'USD', included: true, nexttrade_bill_copy: false, source_treatment: 'ktc_preferred',
    cents: 10000, source_amount_cents: 10000, report_contribution_cents: 10000, signed_cents: -10000 };
  const nt = { ...ktc, id: 'nt-source', company: 'NextTrade', sourceType: 'nexttrade_expense', included: false,
    cents: 0, report_contribution_cents: 0, source_treatment: 'already_ktc', reason: 'KTC source already counted' };
  const render = props => renderToStaticMarkup(React.createElement(ui.SourceRows, {
    onOpen() {}, canBill: true, canInvoice: true, editPermissions: {}, context: 'profitability', ...props,
  }));
  const html = render({ rows: [ktc], selectionControl: () => null, expenseEvidence: row => ui.linkedExpenseEvidence(row, [ktc, nt]) });
  for (const text of ['Original source amount', 'Counted in expenses', 'Counted / KTC preferred source',
    'NextTrade / Rent', '$0.00 counted / Duplicate source / KTC covered', 'Open bill evidence: bill-1']) assert(html.includes(text), text);
  assert(!html.includes('KTC copy of a NextTrade expense'));
  assert(!html.includes('The report uses the underlying NextTrade expense'));
  const funded = render({ rows: [{ ...ktc, category: 'professional_fees', status: 'rtm_funded_bill',
    included: false, cents: 44100, source_amount_cents: 44100, report_contribution_cents: 0,
    rtm_covered_fee_cents: 44100, bill_total_cents: 283100, signed_cents: -44100 }], expenseEvidence: () => [] });
  assert(funded.includes('Additional expense'));
  assert(funded.includes('$441.00 within the $2,831.00 bill'));
  assert(funded.includes('Covered within the linked RTM bill'));
  const unknown = render({ rows: [{ ...ktc, cents: null, source_amount_cents: null, report_contribution_cents: null, signed_cents: null }], expenseEvidence: () => [] });
  assert(unknown.includes('Not available')); assert(!unknown.includes('$0.00'));
  const income = render({ context: 'cash', reviewKind: 'income', selectionControl: () => null,
    rows: [{ id: 'income', company: 'KTC', sourceType: 'bank_transaction', included: true, currency: 'USD',
      cents: 900, source_amount_cents: 900, signed_cents: 900, management_income_cents: 700, management_expense_cents: 0 }] });
  assert(income.includes('$7.00')); assert(!income.includes('$0.00'));

  const focus = { selection: 'old', expense: null, grouping: null };
  const openMetric = new Function('view', 'setSelection', 'setExpenseFocus', 'setGrouping',
    parent.functionCode('openMetric') + '\nreturn openMetric;')('profitability', value => { focus.selection = value; },
    value => { focus.expense = value; }, value => { focus.grouping = value; });
  openMetric('nexttrade_expenses_cents', '2026-11');
  assert.deepEqual(focus.expense, { company: 'NextTrade', month: '2026-11' }); assert.equal(focus.selection, null);
  openMetric('operating_expenses_cents'); assert.deepEqual(focus.expense, { company: 'KTC', month: null });
  const components = name => parent.nodes.filter(node => node.type === 'JSXOpeningElement' && node.name.name === name);
  const attribute = (node, name) => node.attributes.find(attr => attr.type === 'JSXAttribute' && attr.name.name === name);
  const selections = components('ProfitabilityExpenseSelection');
  assert.equal(selections.length, 2, 'Income and expense editors remain separate');
  selections.concat(components('ProfitabilitySalesSelection')).forEach(node => {
    assert(attribute(node, 'onSavedDocument')); assert(attribute(node, 'onBusyChange')); assert(attribute(node, 'externalStale'));
  });
  const expenseEditor = selections.find(node => !attribute(node, 'kind'));
  for (const prop of ['loadedAt', 'onRefresh', 'renderTotal', 'focus']) assert(attribute(expenseEditor, prop), prop);
  assert(components('SourceRows').some(node => attribute(node, 'expenseEvidence')));
  assert(components('SourceRows').some(node => attribute(node, 'reviewKind')?.value?.value === 'income'));
  console.log('PASS merged review interface: KTC-first linked evidence, unknown amounts, income units, expense focus and shared CAS callbacks');
}
const billBridge = verifyAccountingBillBridge();
verifyMergedReviewInterface();
const partialProfitFixture = verifyDrilldowns();
const pTotals = { revenue_cents: 24850000, shipment_cost_cents: 18235000, confirmed_cost_cents: 17895000, shipment_profit_cents: 6615000, operating_expenses_cents: null, known_operating_expenses_cents: 1240000, nexttrade_sales_cents: 0, nexttrade_expenses_cents: 0, operating_result_cents: null, known_operating_result_cents: 5375000, estimated_cost_cents: 340000, missing_cost_count: 2, provisional: true };
pTotals.goods_revenue_cents = 22000000;
pTotals.transport_revenue_cents = 2850000;
const cTotals = { bank_receipts_cents: 22500000, bank_payments_cents: 17800000, bank_net_cents: 4700000, opening_cash_cents: null, closing_cash_cents: null, card_activity_cents: 126000, nexttrade_receipts_cents: 0, nexttrade_payments_cents: 0, management_net_cents: 4700000 };
const row = (id, category, cents, extra = {}) => ({ id, sourceId: id, sourceType: 'vendor_bill', date: '2026-11-18', month: '2026-11', currency: 'USD', company: 'KTC', category, label: 'Reviewed warehouse services', cents: Math.abs(cents), signed_cents: cents, included: true, status: 'reviewed_bill', who: 'Gulf Coast Warehouse', ref: 'B-2641', bill_id: id, ...extra });
function report(options) {
  const profit = { ...pTotals, known_operating_result_cents: options.include_ktc ? 5375000 : 6615000, operating_expenses_cents: options.include_ktc ? null : 0, nexttrade_expenses_cents: options.include_nexttrade ? 90000 : 0, nexttrade_sales_cents: options.include_nexttrade_sales ? 150000 : 0 };
  profit.total_sales_cents = profit.revenue_cents + profit.nexttrade_sales_cents;
  const cash = { ...cTotals, management_net_cents: options.include_ktc ? 4700000 : 0 };
  const accounts = [
    { accountId: 'operating-usd', accountName: 'Operating checking - 4821', currency: 'USD', accountType: 'depository', active: true, count: 86, status: 'NOT_VERIFIED', firstDate: '2026-11-01', lastDate: '2026-11-28', matches: { linked: 72, unlinked: 14 }, duplicateCount: 2, conflictCount: 0 },
    { accountId: 'historical-cad', accountName: 'Historical Canadian account - 1074', currency: 'CAD', accountType: 'depository', active: false, count: 0, status: 'NOT_VERIFIED', matches: { linked: 0 }, duplicateCount: 0, conflictCount: 0 },
  ];
  const result = { schemaVersion: 1, revision: 'fixture-rev-019', generated_at: '2026-11-29T20:10:00Z', status: 'partial', scope: { company: 'KTC', currency: 'USD', from: options.date_from, to: options.date_to },
    profitability: { basis: 'Invoice-date management profitability; reviewed costs; not tax-ready', totals: profit, rows: [row('sale1', 'Sales', 24850000, { sourceType: 'invoice_line', invoice_id: 'invoice1', bill_id: null, label: 'Industrial fabric / INV-2026-184', who: 'Eastern Materials', ref: 'INV-2026-184', release: '1001-267' }), row('bill1', 'KTC overhead', -1240000, { included: options.include_ktc, reason: options.include_ktc ? 'Reviewed service-period bill' : 'Excluded by report settings' }), row('unsafe', 'Shipment costs', -18235000, { label: '=HYPERLINK("unsafe")', sourceType: 'invoice_line', bill_id: null, status: 'estimate', reason: 'Partial supplier evidence pending' })] },
    cash: { basis: 'Settled posting-date bank movement; card activity separate', totals: cash, rows: [row('receipt1', 'Customer receipts', 22500000, { sourceType: 'bank_transaction', bill_id: null, account_id: 'operating-usd', label: 'Customer collections', status: 'posted' }), row('wire1', 'RTM funding', -1000000, { sourceType: 'bank_transaction', bill_id: null, account_id: 'operating-usd', wire_id: 'wire1', label: 'RTM wire - November funding', status: 'posted' })], cardRows: [row('card1', 'Card purchases', -126000, { bill_id: null, sourceType: 'card_activity', included: false })], wireGroups: [{ id: 'wire1', party: 'RTM', date: '2026-11-18', currency: 'USD', sent_cents: 1000000, allocated_cents: 900000, fee_cents: 0, uncategorized_cents: 100000, counted: false, rows: [row('allocation1', 'Supplier bills', -900000, { sourceType: 'wire_allocation', included: false, reason: 'Explains parent wire; not another bank withdrawal' })] }] },
    monthly: [{ month: '2026-10', profitability: { ...profit, revenue_cents: 21900000 }, cash: { ...cash, bank_receipts_cents: 19200000 } }, { month: '2026-11', profitability: profit, cash }],
    warnings: [{ code: 'missing_cost', message: 'Two shipment costs await confirmed supplier evidence.', month: '2026-11' }, { code: 'opening_closing_unavailable', message: 'Reconciled opening and closing balances are not supplied.' }],
    coverage: { status: 'NOT_VERIFIED', from: options.date_from, to: options.date_to, byAccount: accounts, byAccountMonth: accounts.map((a, i) => ({ ...a, month: '2026-11', from: '2026-11-01', to: '2026-11-30', availability: i ? 'NO_SUPPLIED_ACTIVITY' : 'ACTIVITY_PRESENT', credits: i ? 0 : 225000, debits: i ? 0 : 178000, pendingCount: 1, matches: { unlinked: 14 }, originalCategory: { unknown: 8, uncategorized: 3 }, hubCategory: { unknown: 2 }, verification: { reasons: ['INDEPENDENT_SOURCE_EVIDENCE_MISSING'] }, fallbackDateCount: 2, invalidCount: 0 })), ...Object.fromEntries(Array.from({ length: 300 }, (_, i) => ['internal_debug_' + i, 'DO_NOT_RENDER_DEBUG'])) },
  };
  result.cash.wireGroups[0].refunded_cents = 50000;
  result.cash.wireGroups[0].uncategorized_cents = 50000;
  const splitRows = [row('split-rent', 'Rent', -30000, { bank_id: 'split-bank', included: false, sourceType: 'bank_split' }), row('split-utility', 'Utilities', -20000, { bank_id: 'split-bank', included: false, sourceType: 'bank_split' })];
  const invalidParent = row('split-invalid', 'Unallocated bank payment', -10000, { bill_id: null, sourceType: 'bank_transaction' });
  result.cash.rows.push(row('split-bank', 'Combined payment', -50000, { sourceType: 'bank_transaction', bill_id: null }), invalidParent);
  result.cash.splitGroups = [{ id: 'split-bank', date: '2026-11-18', currency: 'USD', cents: 50000, valid: true, counted: false, rows: splitRows }, { id: 'split-invalid', date: '2026-11-18', currency: 'USD', cents: 10000, valid: false, counted: false, rows: [row('overallocated', 'Allocation conflict', -20000, { included: false, status: 'conflict' })] }];
  result.cash.groups = [
    { key: 'receipts', label: 'Customer receipts', currency: 'USD', cents: 22500000, rows: [result.cash.rows[0]] },
    { key: 'supplier', label: 'Supplier bills', currency: 'USD', cents: -900000, rows: result.cash.wireGroups[0].rows.map(r => ({ ...r, included: true, presentation_only: true })) },
    ...splitRows.map(r => ({ key: r.id, label: r.category, currency: 'USD', cents: r.signed_cents, rows: [{ ...r, included: true, presentation_only: true }] })),
    { key: 'invalid', label: invalidParent.category, currency: 'USD', cents: -10000, rows: [invalidParent] },
  ];
  return result;
}

function rtmReport(options) {
  const result = report(options);
  const pending = row('rtm-approved', 'inbound_allowance', 450000, {
    sourceType: 'wire_approved_bill', bill_id: 'rtm-pending-bill', ref: 'RTM-PENDING-1',
    who: 'RTM fixture supplier', included: false, signed_cents: null, status: 'approved_payment_pending',
    request_label: 'RTM fixture request', approved_at: '2026-11-19T12:00:00Z', bill_date: '2026-11-17',
    reason: 'Bill linked by two signatures. Payment is pending.', reduces_professional_fees: false,
    bill_total_cents: 600000, cost_overlap_cents: 300000, provisional_overlap_reduction_cents: 300000,
    validated_fee_reduction_cents: 0, funding_not_represented_cents: 150000, bill_unfunded_cents: 150000,
    cost_coverage_status: 'partial', cost_coverage: [{ id: 'rtm-cost-pending', bill_id: 'rtm-pending-bill',
      component_id: 'fixture-order:inbound_allowance', represented_cents: 300000,
      component: 'inbound_allowance', invoice_id: 'rtm-invoice-184', ref: 'INV-RTM-184', who: 'Eastern Materials', release: '1001-267',
      date: '2026-10-20', outside_period: true, report_excluded: true }],
  });
  const paid = row('rtm-paid', 'freight_cost', -400000, {
    sourceType: 'wire_allocation', bill_id: 'rtm-validated-bill', ref: 'RTM-VALIDATED-2',
    who: 'RTM fixture carrier', included: false, status: 'allocation', paid_date: '2026-11-20',
    bill_date: '2026-11-16', reason: 'Explains parent wire; not another bank withdrawal',
    reduces_professional_fees: true, bill_total_cents: 450000, cost_overlap_cents: 250000,
    provisional_overlap_reduction_cents: 0, validated_fee_reduction_cents: 250000,
    funding_not_represented_cents: 150000, bill_unfunded_cents: 50000,
    cost_coverage_status: 'partial', cost_coverage: [],
  });
  const remainder = row('rtm-unallocated', 'professional_fees', -90000, {
    sourceType: 'wire_remainder', bill_id: null, ref: 'Unallocated RTM cash',
    included: false, status: 'provisional_fee', reason: 'Already included in parent bank withdrawal',
  });
  result.cash.wireGroups = [{
    id: 'wire-rtm', party: 'RTM', date: '2026-11-18', currency: 'USD', valid: true, counted: false,
    sent_cents: 1000000, allocated_cents: 400000, approved_pending_cents: 450000,
    fee_cents: 10000, refunded_cents: 50000, cost_overlap_cents: 550000,
    provisional_overlap_reduction_cents: 300000, validated_fee_reduction_cents: 250000,
    provisional_fee_cents: 390000, funding_balance_cents: 90000, uncategorized_cents: 90000,
    rows: [pending, paid, remainder],
  }, {
    id: 'wire-rtm-incomplete', party: 'RTM incomplete', date: '2026-11-21', currency: 'USD',
    valid: false, counted: false, sent_cents: 250000, allocated_cents: null, approved_pending_cents: null,
    fee_cents: null, refunded_cents: null, provisional_fee_cents: null, uncategorized_cents: null,
    funding_balance_cents: null, rows: [],
  }];
  result.profitability.rows.push(...[pending, paid].map(part => ({ ...part,
    id: 'explanation:' + part.id, sourceType: 'rtm_payment_explanation', category: 'professional_fees',
    wire_id: 'wire-rtm', original_category: part.category, report_contribution_cents: 0,
    report_excluded: true, report_selected: false, selection_eligible: false,
    reason: 'Represented cost reduces RTM Professional Fees once; payment and validation remain separate.',
  })), row('unrelated-rtm-bill', 'rent', -12300, { ref: 'UNRELATED-BILL', bill_id: 'unrelated-rtm-bill' }));
  return result;
}

(async () => {
  if (process.argv.includes('--unit')) return;
  let playwright;
  try { playwright = process.env.PLAYWRIGHT_MODULE_PATH ? require(process.env.PLAYWRIGHT_MODULE_PATH) : req('playwright'); }
  catch { throw new Error('Playwright is required. Set PLAYWRIGHT_MODULE_PATH to the installed package directory. No packages are installed by this test.'); }
  const { chromium } = playwright;
  const source = read('src/components/ProfitabilityCashFlowTab.jsx');
  const css = read('src/components/ProfitabilityCashFlowTab.module.css');
  const ladderStyles = {};
  const ladderCss = read('src/components/ProfitabilityProfitLadder.module.css').replace(/\.([a-zA-Z][\w-]*)/g, (_, name) => '.' + (ladderStyles[name] = 'ladder_' + name));
  const styles = Object.fromEntries([...css.matchAll(/\.([a-zA-Z][\w-]*)/g)].map(m => [m[1], m[1]]));
  const globalTree = req('postcss').parse(read('src/app/globals.css'));
  globalTree.walkAtRules('import', rule => rule.remove());
  const globalCss = (await req('postcss')([req('tailwindcss')({ content: [{ raw: source, extension: 'jsx' }, { raw: read('src/components/BillPeek.jsx'), extension: 'jsx' }], theme: { extend: {} }, plugins: [] })]).process(globalTree, { from: undefined })).css;
  const script = `const modules={};function define(name,fn){const exports={};fn(require,exports);modules[name]=exports;}function require(name){if(name==='react')return React;if(name==='react-dom')return ReactDOM;if(name==='lucide-react')return LucideReact;if(name==='./ProfitabilityProfitLadder.module.css')return ${JSON.stringify(ladderStyles)};if(name.endsWith('.module.css'))return ${JSON.stringify(styles)};if(name==='../lib/supabase'||name==='./supabase')return {supabase:{auth:{getSession:async()=>({data:{session:{access_token:'fixture-bearer'}}})}}};if(name==='./InvoicePeek')return {default:({invoiceId,onClose})=>React.createElement('section',{'aria-label':'Fixture invoice destination'},React.createElement('p',{'data-invoice-id':invoiceId},'Fixture invoice'),React.createElement('button',{type:'button',onClick:onClose},'Close invoice')),__esModule:true};if(modules[name])return modules[name];throw Error('Missing module '+name);}
  define('../lib/hub-fetch',function(require,exports){${compile('src/lib/hub-fetch.js')}});
  define('../lib/expense-report-events',function(require,exports){${compile('src/lib/expense-report-events.js')}});
  define('../lib/cat-picker-state',function(require,exports){${compile('src/lib/cat-picker-state.js')}});
  define('../lib/profitability-cash-drilldown',function(require,exports){${compile('src/lib/profitability-cash-drilldown.js')}});
  define('../lib/profitability-report-selections',function(require,exports){${compile('src/lib/profitability-report-selections.js')}});
  define('../lib/profitability-order-costs',function(require,exports){${compile('src/lib/profitability-order-costs.js')}});
  define('./ProfitabilityOrderCosts',function(require,exports){${compile('src/components/ProfitabilityOrderCosts.jsx')}});
  define('./ProfitabilityNexttradeCosts',function(require,exports){${compile('src/components/ProfitabilityNexttradeCosts.jsx')}});
  define('../lib/profitability-profit-ladder',function(require,exports){${compile('src/lib/profitability-profit-ladder.js')}});
  define('./ProfitabilityProfitLadder',function(require,exports){${compile('src/components/ProfitabilityProfitLadder.jsx')}});
  define('./ProfitabilitySalesSelection',function(require,exports){${compile('src/components/ProfitabilitySalesSelection.jsx')}});
  define('./ProfitabilityCategoryEditor',function(require,exports){${compile('src/components/ProfitabilityCategoryEditor.jsx')}});
  define('./ProfitabilityExpenseSelection',function(require,exports){${compile('src/components/ProfitabilityExpenseSelection.jsx')}});
  define('./InboundCostMappingsPanel',function(require,exports){exports.__esModule=true;exports.default=({active,onClose,onChanged})=>active?React.createElement('section',{'aria-label':'Fixture inbound mapping boundary'},React.createElement('button',{type:'button',onClick:onChanged},'Fixture mapping changed'),React.createElement('button',{type:'button',onClick:onClose},'Close inbound mapping fixture')):null;});
  // Snapshot recovery is exercised with the real panel in its own browser suite.
  define('./ProfitabilityEstimateSnapshotsPanel',function(require,exports){exports.__esModule=true;exports.snapshotRecoveryScope=()=>null;exports.retainSnapshotRecoveryScope=()=>[];exports.default=({active,onClose})=>active?React.createElement('section',{'aria-label':'Fixture snapshot boundary'},React.createElement('button',{type:'button',onClick:onClose},'Close snapshot fixture')):null;});
  define('./NextradeCostMappingPanel',function(require,exports){exports.__esModule=true;exports.default=()=>null;});
  define('./NextradeCostMatchPanel',function(require,exports){exports.__esModule=true;exports.default=()=>null;});
  define('./NextradeReportCostsPanel',function(require,exports){${compile('src/components/NextradeReportCostsPanel.jsx')}});
  define('./BillPeek',function(require,exports){${compile('src/components/BillPeek.jsx')}});
  define('component',function(require,exports){${compile('src/components/ProfitabilityCashFlowTab.jsx')}});
  window.billOpenCalls=[];
  window.billReturnEvents=[];
  window.addEventListener('nt-acct-returned',event=>window.billReturnEvents.push(event.detail));
  function App(){
    const [active,setActive]=React.useState(true);
    const [billCallback,setBillCallback]=React.useState(false);
    const [billNavigation,setBillNavigation]=React.useState(false);
    const [sub,setSub]=React.useState('profitability_cash_flow');
    const [back,setBack]=React.useState(null);
    const [billTarget,setBillTarget]=React.useState(null);
    const [,setCostGroupTarget]=React.useState(null);
    const [,setVendorBalancesReturn]=React.useState(null);
    const props={};
    ${billBridge.functions}
    ${billBridge.declarations}
    const billProps=${billBridge.billProps};
    const [access,setAccess]=React.useState({role:'super_admin',modulePerms:{}});
    window.setFixtureActive=setActive;
    window.setFixtureBillCallback=setBillCallback;
    window.setFixtureBillNavigation=setBillNavigation;
    window.setFixtureAccess=setAccess;
    return React.createElement(React.Fragment,null,
      React.createElement(modules.component.default,{userProfile:{id:'fixture-user',role:access.role},modulePerms:access.modulePerms,
        active:active&&sub==='profitability_cash_flow',onOpenBill:billCallback?target=>{window.billOpenCalls.push(target);if(billNavigation)openBillFrom(target);}:undefined}),
      sub==='bills'&&React.createElement('section',{'aria-label':'Fixture bill destination',className:'root'},
        React.createElement('h2',null,'Bill '+billProps.openBillTarget.bill_number),
        React.createElement('p',{'data-bill-id':billProps.openBillTarget.id},billProps.openBillTarget.title),
        React.createElement('p',null,'Opened from '+billProps.openedFromLabel),
        React.createElement('button',{type:'button',className:'sourceButton',onClick:billProps.onBackFromBill},'Back to '+billProps.backFromBillLabel)));
  }ReactDOM.createRoot(document.getElementById('app')).render(React.createElement(App));`;
  const assets = { '/react.js': fs.readFileSync(path.join(path.dirname(req.resolve('react/package.json')), 'umd/react.development.js')), '/react-dom.js': fs.readFileSync(path.join(path.dirname(req.resolve('react-dom/package.json')), 'umd/react-dom.development.js')), '/lucide.js': fs.readFileSync(path.join(path.dirname(req.resolve('lucide-react/package.json')), 'dist/umd/lucide-react.js')), '/app.js': script, '/style.css': globalCss + '\n' + css + '\n' + ladderCss + '\nbody{margin:0;font-family:Arial,sans-serif}.fixture-header{height:48px;padding:12px 24px;color:#dde4e5;font-size:14px}.fixture-main{margin:0 24px 24px}@media(max-width:600px){.fixture-header{padding:12px}.fixture-main{margin:0 8px 8px}}' };
  const server = http.createServer((request, response) => {
    if (assets[request.url]) { response.setHeader('Content-Type', (request.url.endsWith('.css') ? 'text/css' : 'text/javascript') + '; charset=utf-8'); response.end(assets[request.url]); }
    else if (request.url === '/') { response.setHeader('Content-Type', 'text/html; charset=utf-8'); response.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><header class="fixture-header">Hub / Accounting <span style="float:right;font-size:12px">UI verification fixture</span></header><main class="fixture-main" id="app"></main><script src="/react.js"></script><script>window.react=React;</script><script src="/react-dom.js"></script><script src="/lucide.js"></script><script src="/app.js"></script></body></html>'); }
    else { response.statusCode = 404; response.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  console.log('Fixture server: http://127.0.0.1:' + port);
  console.log('Fixture artifacts: ' + output);
  let browser, page;
  try {
    const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
    const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH || (process.platform === 'win32' && fs.existsSync(edge) ? edge : undefined);
    browser = await chromium.launch({ executablePath, headless: true });
    page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
    const errors = [], requests = [], externalRequests = [];
    page.on('pageerror', error => { errors.push(error.message); console.error('Browser:', error.message); });
    await page.route('**/*', route => {
      if (new URL(route.request().url()).origin === 'http://127.0.0.1:' + port) return route.fallback();
      externalRequests.push(route.request().url());
      return route.abort('blockedbyclient');
    });
    let mode = 'success';
    let holdReport = null, drillFixture = null;
    let eliteReport = null, orderReport = null;
    if (process.env.PCF_ELITE_SNAPSHOT) {
      require('sucrase/register');
      const { snapshotDb } = require('./verify-profitability-sales-live');
      const { loadCashProfitability } = require('../src/lib/profitability-cash-source');
      const { buildProfitabilityCashFlow } = require('../src/lib/profitability-cash-flow');
      const snapshot = JSON.parse(fs.readFileSync(process.env.PCF_ELITE_SNAPSHOT, 'utf8'));
      const source = await loadCashProfitability(snapshotDb(snapshot, new Map()), { floor: null });
      orderReport = buildProfitabilityCashFlow({ profitability: { ...source, cells: source.cells.filter(c => c.invoice === 'AMERICA 1736') } }, { from: '2026-06-01', to: '2026-06-30', currency: 'USD', include_ktc: false });
      const ids = new Set(source.cells.filter(c => c.invoice === 'AMERICA 1758').map(c => c.invoice_id));
      source.cells = source.cells.filter(c => ids.has(c.invoice_id)).map(c => ({ ...c, customer: 'ELITE PAPER' }));
      eliteReport = buildProfitabilityCashFlow({ profitability: source }, { from: '2026-06-01', to: '2026-06-30', currency: 'USD', include_ktc: false });
      assert.equal(eliteReport.profitability.totals.goods_profit_cents, 130719);
      assert.equal(eliteReport.profitability.totals.transport_profit_cents, 15000);
      assert.equal(eliteReport.profitability.totals.shipment_profit_cents, 145719);
      const safeScript = value => String(value).replace(/<\/script/gi, '<\\/script');
      const offline = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Elite Paper 1758 - Profitability review</title><style>' + assets['/style.css'] + '</style></head><body><header class="fixture-header">ELITE PAPER / AMERICA 1758 - saved-data review, not live. Expand totals and groups below. Source editing is disabled.</header><main class="fixture-main" id="app"></main>'
        + '<script>' + safeScript(assets['/react.js']) + '</script><script>window.react=React;</script><script>' + safeScript(assets['/react-dom.js']) + '</script><script>' + safeScript(assets['/lucide.js']) + '</script>'
        + '<script>const savedReport=' + safeScript(JSON.stringify(eliteReport)) + ';window.fetch=async function(url){return String(url).includes("profitability-cash-flow")?{ok:true,status:200,json:async()=>({ok:true,report:savedReport})}:{ok:false,status:403,json:async()=>({ok:false,error:"Saved-data review only. Open source records in the live Hub."})};};</script>'
        + '<script>' + safeScript(script.replace("React.useState({role:'super_admin',modulePerms:{}})", "React.useState({role:'staff',modulePerms:{}})")) + '</script></body></html>';
      fs.writeFileSync(path.join(output, 'elite-interactive.html'), offline);
    }
    await page.route('**/api/accounting/profitability-cash-flow', async route => {
      const request = route.request();
      const options = request.postDataJSON();
      requests.push({ options, method: request.method(), authorization: request.headers().authorization });
      const payload = mode === 'success' ? { ok: true, report: eliteReport || (typeof drillFixture === 'function' ? drillFixture(options) : drillFixture) || report(options) } : { ok: false, error: mode === '401' ? 'Session expired. Sign in again.' : 'One source is temporarily unavailable.' };
      if (holdReport) await holdReport;
      await route.fulfill({ status: mode === 'success' ? 200 : mode === '401' ? 401 : 503, contentType: 'application/json', body: JSON.stringify(payload) });
    });
    const loaded = async () => { await page.getByRole('status').filter({ hasText: 'Report loaded' }).waitFor(); };
    const waitNoReport = async () => { await page.getByRole('status').filter({ hasText: 'No report loaded' }).waitFor(); };
    let manualRefreshes = 0;
    const startRefresh = async (button = 'Refresh report') => {
      manualRefreshes++;
      const control = typeof button === 'string' ? page.getByRole('button', { name: button, exact: true }) : button;
      await control.click();
    };
    const refreshReport = async (button) => {
      const refreshed = page.waitForResponse(response => response.url().endsWith('/api/accounting/profitability-cash-flow'));
      await startRefresh(button);
      await refreshed;
      await loaded();
      assert.equal(requests.length, manualRefreshes, 'Only a report action or successful category save reloads the report');
    };
    const withoutFetch = async (label, action) => {
      const before = requests.length;
      await action();
      await page.waitForTimeout(100);
      assert.equal(requests.length, before, label + ' must not fetch');
    };
    const changeAccess = async access => {
      await withoutFetch('Access change', async () => {
        await page.evaluate(value => window.setFixtureAccess(value), access);
        await waitNoReport();
      });
      await refreshReport();
    };
    const reloadReport = async () => {
      await withoutFetch('Mount', async () => { await page.reload(); await waitNoReport(); });
      await refreshReport();
    };
    const testExpenseControls = () => require('./test-profitability-expense-selection-ui')({ page, report, row, compile, refreshReport, reloadReport,
      withoutFetch, requests, output, setFixture: value => { drillFixture = value; } });
    await page.clock.install();
    await page.goto('http://127.0.0.1:' + port);
    await page.getByRole('status').filter({ hasText: 'No report loaded' }).waitFor();
    assert.equal(requests.length, 0, 'Mount must not fetch before Refresh');
    await refreshReport();
    if (process.argv.includes('--unit-correction')) {
      const displayed = await page.getByRole('table').allTextContents();
      assert(displayed.length > 0);
      const notice = page.getByText(/Source records changed. Displayed amounts/);
      await withoutFetch('Saved Nextrade unit confirmation', async () => {
        await page.evaluate(() => window.dispatchEvent(new Event('nt-nextrade-cost-units-changed')));
        await notice.waitFor();
      });
      assert.deepEqual(await page.getByRole('table').allTextContents(), displayed);
      await refreshReport();
      await notice.waitFor({state:'detached'});
      assert.equal(requests.length,2);
      assert.deepEqual(errors,[]); assert.deepEqual(externalRequests,[]);
      console.log('PASS: unit correction marks the displayed report stale. Amounts and request count stay fixed until manual Refresh.');
      return;
    }
    if (process.argv.includes('--history-notice')) {
      const checks = [], notice = page.getByRole('note', { name: 'Limited-history receipt costing', exact: true });
      const mark = name => { checks.push(name); console.log('PASS history notice: ' + name); };
      assert.equal(await notice.count(), 0); mark('unrestricted report has no limited-history claim');
      drillFixture = options => ({ ...report(options), inbound_history: { basis: 'in_window_evidence', limited: true,
        floor: '2026-06-01', label: 'Limited history: in-window bill evidence only.' } });
      await refreshReport();
      for (const width of [1440, 390, 320]) {
        await withoutFetch('History notice viewport', () => page.setViewportSize({ width, height: width === 1440 ? 1000 : 844 }));
        await notice.waitFor({ state: 'visible' });
        const text = await notice.innerText();
        assert(text.includes('from 2026-06-01'));
        assert(text.includes('Estimates remain where eligible in-window evidence is unavailable.'));
        assert(text.includes('Figures may differ from a full-history report.'));
        assert(await notice.evaluate(node => !node.closest('details')));
        const box = await notice.boundingBox();
        assert(box.x >= 0 && box.x + box.width <= width + 1, 'Notice fits the viewport');
        assert(await notice.evaluate(node => node.scrollWidth <= node.clientWidth + 1), 'Notice text wraps');
        await notice.scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(output, `limited-history-${width}.png`), fullPage: false });
        mark('visible and wrapped outside disclosures at ' + width);
      }
      await withoutFetch('Cash view change', () => page.getByRole('tab', { name: 'Cash Movement', exact: true }).click());
      await refreshReport(); await notice.waitFor({ state: 'visible' });
      assert((await notice.innerText()).includes('Estimates remain')); mark('cash view shows same costing limitation');
      drillFixture = options => ({ ...report(options), scope: { ...report(options).scope, history_limited: true } });
      await refreshReport();
      assert.equal(await notice.count(), 0);
      assert(await page.getByText('History is limited to the authorized period.', { exact: false }).isVisible());
      mark('generic history scope does not invent receipt-cost evidence');
      assert.equal(requests.length, manualRefreshes); assert.deepEqual(errors, []); assert.deepEqual(externalRequests, []);
      mark('manual refresh only; no browser errors or external requests');
      fs.writeFileSync(path.join(output, 'history-notice-results.json'), JSON.stringify({ passed: true, count: checks.length,
        checks, viewports: [1440, 390, 320], requests: requests.length, errors, externalRequests }, null, 2));
      console.log('PASS history notice UI: ' + checks.length + '/' + checks.length + '; artifacts: ' + output);
      return;
    }
    if (process.argv.includes('--inbound-entry')) {
      const inboundEntry = page.getByRole('button', { name: 'Inbound cost mappings', exact: true });
      await withoutFetch('Opening inbound mappings', async () => {
        await inboundEntry.click();
        await page.getByRole('region', { name: 'Fixture inbound mapping boundary' }).waitFor();
        assert.equal(await inboundEntry.getAttribute('aria-expanded'), 'true');
      });
      await withoutFetch('Mapping saved event', async () => {
        await page.getByRole('button', { name: 'Fixture mapping changed', exact: true }).click();
        await page.getByText('Source records changed. Displayed amounts have not been recalculated. Press Refresh report when ready.', { exact: true }).waitFor();
      });
      await withoutFetch('Closing inbound mappings', async () => {
        await page.getByRole('button', { name: 'Close inbound mapping fixture', exact: true }).click();
        assert.equal(await inboundEntry.getAttribute('aria-expanded'), 'false');
        assert(await inboundEntry.evaluate(node => node === document.activeElement));
      });
      console.log('PASS inbound mapping entry: open/change/close never POST a report; focus returns');
      assert.deepEqual(errors, []);
      assert.deepEqual(externalRequests, []);
      return;
    }
    if (process.argv.includes('--expense-controls')) {
      await testExpenseControls();
      assert.deepEqual(errors, []);
      assert.equal(requests.length, manualRefreshes);
      return;
    }
    if (eliteReport) {
      await page.getByLabel('Period', { exact: true }).selectOption('custom');
      await page.getByLabel('From', { exact: true }).fill('2026-06-01');
      await page.getByLabel('To', { exact: true }).fill('2026-06-30');
      await page.getByLabel('Include KTC transactions').uncheck();
      await waitNoReport(); await refreshReport();
      await page.getByRole('button', { name: 'Product profit breakdown', exact: true }).getByText('$1,307.19', { exact: true }).waitFor();
      const beforeShipment = requests.length;
      await page.getByRole('button', { name: 'Goods sales breakdown', exact: true }).click();
      await page.getByLabel('Breakdown grouping', { exact: true }).selectOption('shipment');
      const shipment = page.getByRole('region', { name: 'Selected total breakdown', exact: true });
      await shipment.getByRole('button', { name: 'Invoice AMERICA 1758', exact: true }).waitFor();
      assert.match(await shipment.innerText(), /Gross product P&L/);
      assert.match(await shipment.innerText(), /Net shipment P&L/);
      assert.match(await shipment.locator('.shipmentMetrics').innerText(), /\$1,457\.19/);
      assert.match(await shipment.locator('.shipmentMetrics').innerText(), /\$150\.00/);
      assert(!/49eb1985|9f44aa84/.test(await shipment.innerText()), 'Technical IDs must not be the shipment label');
      await shipment.getByRole('button', { name: 'Invoice AMERICA 1758', exact: true }).click();
      await page.locator('dialog[open][aria-label="Invoice evidence"]').waitFor({ state: 'attached' });
      await page.keyboard.press('Escape');
      assert.equal(requests.length, beforeShipment, 'Shipment grouping and invoice action do not refresh the report');
      for (const width of [1440, 390, 320]) {
        await page.setViewportSize({ width, height: 1000 });
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        await shipment.screenshot({ path: path.join(output, `elite-shipment-${width}.png`) });
      }
      await page.setViewportSize({ width: 1440, height: 1000 });
      await shipment.getByRole('button', { name: 'Close breakdown', exact: true }).click();
      await page.screenshot({ path: path.join(output, 'elite-overview.png'), fullPage: true });
      await page.getByRole('button', { name: 'Product profit breakdown', exact: true }).click();
      await page.getByRole('heading', { name: /Product profit/ }).waitFor();
      const breakdown = page.locator('section').filter({ has: page.getByRole('heading', { name: /Product profit \/ Full period/ }) }).last();
      for (const summary of await breakdown.locator('summary').all()) { await summary.click(); }
      await page.screenshot({ path: path.join(output, 'elite-product-breakdown.png'), fullPage: true });
      eliteReport = orderReport;
      await reloadReport();
      await page.evaluate(() => window.setFixtureBillCallback(true));
      await page.getByRole('button', { name: 'Total order costs breakdown', exact: true }).click();
      const orderBreakdown = page.getByRole('region', { name: 'Selected total breakdown', exact: true });
      await orderBreakdown.locator('summary').filter({ hasText: /^AMERICA 1736/ }).click();
      await orderBreakdown.getByText('Total order costs', { exact: true }).waitFor();
      assert.match(await orderBreakdown.innerText(), /\$20,608\.96/);
      assert.match(await orderBreakdown.innerText(), /\$11,694\.64/);
      assert.equal(await orderBreakdown.getByRole('region', { name: 'Supporting cost bills' }).count(), 0, 'Bill lists are hidden until a cost is expanded');
      const beforeExpansion = requests.length;
      await orderBreakdown.locator('summary').filter({ hasText: /^Product cost/ }).click();
      await orderBreakdown.getByText('Method: quantity-weighted purchase average from the 90 days up to the invoice date.', { exact: true }).waitFor();
      assert.match(await orderBreakdown.innerText(), /\$15,032\.12/);
      assert.match(await orderBreakdown.innerText(), /61,910\.075/);
      assert.match(await orderBreakdown.innerText(), /\$0\.242806\/lb/);
      assert.match(await orderBreakdown.innerText(), /\$12,351\.38/);
      assert.match(await orderBreakdown.innerText(), /Texas \(1002\)/);
      assert.equal(await orderBreakdown.getByRole('region', { name: 'Supporting cost bills' }).getByRole('row').count(), 8);
      await orderBreakdown.getByRole('button', { name: 'Bill 14363', exact: true }).click();
      assert.equal(await page.evaluate(() => window.billOpenCalls.at(-1).bill_number), '14363');
      assert.equal(requests.length, beforeExpansion, 'Expanding order costs must not reload the report');
      for (const width of [1440, 390, 320]) {
        await page.setViewportSize({ width, height: 1000 });
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Order evidence must not overflow the page');
        await page.screenshot({ path: path.join(output, `america-1736-cost-evidence-${width}.png`), fullPage: true });
      }
      assert.deepEqual(errors, []);
      console.log('PASS Elite shipment P&L and invoice action; AMERICA 1736 Texas pool formula, 7 bill lines, bill action, no reload and desktop/mobile. Screenshots: ' + output);
      return;
    }
    assert.equal(requests[0].authorization, 'Bearer fixture-bearer');
    assert.equal(requests[0].method, 'POST');
    assert.equal(await page.getByText('DO_NOT_RENDER_DEBUG').count(), 0);
    assert.equal(await page.getByText('Accounts in scope', { exact: true }).count(), 1);
    const checkLayout = async label => {
      const geometry = await page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth, controls: [...document.querySelectorAll('.controls input,.controls select,.iconButton')].map(el => { const r = el.getBoundingClientRect(); return { x: r.x, right: r.right, width: r.width }; }), metrics: [...document.querySelectorAll('.metrics > div')].map(el => { const r = el.getBoundingClientRect(); return { x: r.x, right: r.right, top: r.top, bottom: r.bottom }; }) }));
      assert(geometry.scroll <= geometry.width + 1, label + ': page overflow ' + JSON.stringify(geometry));
      for (const control of geometry.controls) assert(control.x >= 0 && control.right <= geometry.width + 1 && control.width > 0, label + ': clipped control');
      for (let i = 0; i < geometry.metrics.length; i++) for (let j = i + 1; j < geometry.metrics.length; j++) { const a = geometry.metrics[i], b = geometry.metrics[j]; assert(!(a.x < b.right - 1 && b.x < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1), label + ': overlapping totals'); }
      console.log(label + ': layout passed (' + geometry.width + 'px)');
    };
    await checkLayout('Desktop');
    const totalSales = page.getByRole('button', { name: 'Total sales breakdown', exact: true });
    assert.match(await totalSales.innerText(), /\$248,500.00/);
    assert.match(await totalSales.innerText(), /Included Nextrade sales: \$0.00/);
    const nameGroups = await page.evaluate(() => {
      const rows = [{ ref: 'NT-100', release: '1001-267', currency: 'USD', sourceType: 'nexttrade_invoice_line', who: 'Eastern Materials' },
        { ref: 'NT-100', release: '1001-267', currency: 'USD', sourceType: 'nexttrade_invoice_line', who: 'Eastern Materials' }];
      return ['invoice', 'shipment'].map(grouping => modules.component.groupSourceRows(rows, grouping));
    });
    assert.equal(nameGroups[0][0].label, 'NT-100 / Eastern Materials');
    assert.equal(nameGroups[1][0].label, '1001-267 / Eastern Materials');
    assert.equal(nameGroups[0][0].rows.length, 2);
    await page.locator('.metrics > div').filter({ hasText: 'Goods sales' }).getByText('$220,000.00', { exact: true }).waitFor();
    await page.locator('.metrics > div').filter({ hasText: 'Shipping charged' }).getByText('$28,500.00', { exact: true }).waitFor();
    assert.equal(await page.getByRole('columnheader', { name: 'Goods sales', exact: true }).count(), 0, 'Monthly overview starts with the essential totals');
    await withoutFetch('Expanded monthly columns', () => page.getByLabel('All monthly columns', { exact: true }).check());
    assert.equal(await page.getByRole('columnheader', { name: 'Goods sales', exact: true }).count(), 1);
    assert.equal(await page.getByRole('columnheader', { name: 'Shipping charged', exact: true }).count(), 1);
    await withoutFetch('Compact monthly columns', () => page.getByLabel('All monthly columns', { exact: true }).uncheck());
    await page.screenshot({ path: path.join(output, 'desktop-profitability.png'), fullPage: true });
    await withoutFetch('Custom date edits', async () => {
      await page.getByLabel('Period', { exact: true }).selectOption('custom');
      await page.getByLabel('From', { exact: true }).fill('2026-10-01');
      await page.getByLabel('To', { exact: true }).fill('2026-11-30');
      await waitNoReport();
    });
    await refreshReport();
    assert.equal(requests.at(-1).options.date_from, '2026-10-01');
    assert.equal(requests.at(-1).options.date_to, '2026-11-30');
    await withoutFetch('Period selection', async () => {
      await page.getByLabel('Period', { exact: true }).selectOption('quarter');
      await waitNoReport();
    });
    await refreshReport();
    await withoutFetch('KTC option', async () => { await page.getByLabel('Include KTC transactions').uncheck(); await waitNoReport(); });
    await refreshReport();
    await withoutFetch('NextTrade sales option', async () => { await page.getByLabel('Include NextTrade sales', { exact: true }).check(); await waitNoReport(); });
    await refreshReport();
    assert.equal(requests.at(-1).options.include_nexttrade, false);
    assert.equal(requests.at(-1).options.include_nexttrade_sales, true);
    await page.locator('.metrics').getByText('$1,500.00', { exact: true }).waitFor();
    assert.match(await totalSales.innerText(), /\$250,000.00/);
    assert.match(await totalSales.innerText(), /Included Nextrade sales: \$1,500.00/);
    await withoutFetch('Total sales breakdown', async () => {
      await totalSales.click();
      const detail = page.getByRole('region', { name: 'Selected total breakdown', exact: true });
      await detail.getByRole('button', { name: '+ NextTrade sales', exact: true }).waitFor();
      await detail.getByRole('button', { name: 'Close breakdown', exact: true }).click();
    });
    await withoutFetch('NextTrade expense option', async () => { await page.getByLabel('Include NextTrade expenses', { exact: true }).check(); await waitNoReport(); });
    await refreshReport();
    assert.equal(requests.at(-1).options.include_ktc, false);
    assert.equal(requests.at(-1).options.include_nexttrade_sales, true);
    await withoutFetch('Cash tab', () => page.getByRole('tab', { name: 'Cash Movement', exact: true }).click());
    await loaded();
    assert(await page.getByLabel('Include KTC transactions').isChecked());
    assert(!(await page.getByLabel('Include NextTrade expenses', { exact: true }).isChecked()));
    assert(!(await page.getByLabel('Include NextTrade receipts', { exact: true }).isDisabled()));
    await withoutFetch('Profitability tab', () => page.getByRole('tab', { name: 'Profitability', exact: true }).click()); await loaded();
    assert(!(await page.getByLabel('Include KTC transactions').isChecked()));
    assert(await page.getByLabel('Include NextTrade sales', { exact: true }).isChecked());
    const beforeGrouping = requests.length;
    await page.getByLabel('Group by', { exact: true }).selectOption('counterparty');
    assert.equal(requests.length, beforeGrouping);
    const downloadEvent = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export CSV', exact: true }).click();
    const download = await downloadEvent;
    await download.saveAs(path.join(output, 'profitability-export.csv'));
    const csv = fs.readFileSync(path.join(output, 'profitability-export.csv'), 'utf8');
    for (const value of ['fixture-rev-019', 'counterparty', 'include_ktc', 'stale_error', 'source', "'=HYPERLINK", 'Not available', 'goods_revenue_cents', 'transport_revenue_cents']) assert(csv.includes(value), 'CSV missing ' + value);
    mode = '503';
    await startRefresh();
    await page.getByRole('alert').filter({ hasText: 'Stale report.' }).waitFor();
    assert(await page.getByRole('heading', { name: 'Monthly comparison', exact: true }).isVisible());
    assert(!(await page.getByRole('button', { name: 'Export CSV', exact: true }).isDisabled()));
    await page.screenshot({ path: path.join(output, 'desktop-stale.png'), fullPage: true });
    mode = '401';
    await startRefresh();
    await page.getByRole('alert').filter({ hasText: 'Session expired.' }).waitFor();
    assert.equal(await page.getByRole('heading', { name: 'Monthly comparison', exact: true }).count(), 0);
    assert(await page.getByRole('button', { name: 'Export CSV', exact: true }).isDisabled());
    await page.screenshot({ path: path.join(output, 'desktop-401.png'), fullPage: true });
    mode = 'success';
    await refreshReport();
    await withoutFetch('KTC option', () => page.getByLabel('Include KTC transactions').check()); await refreshReport();
    await page.getByLabel('Group by', { exact: true }).selectOption('category');
    await page.locator('summary').filter({ hasText: /^KTC overhead/ }).click();
    await page.getByRole('button', { name: 'Bill', exact: true }).first().click();
    await page.locator('dialog').waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('dialog').count(), 0);
    await page.evaluate(() => window.setFixtureBillCallback(true));
    await page.getByRole('button', { name: 'Bill', exact: true }).first().click();
    assert.deepEqual(await page.evaluate(() => window.billOpenCalls), [{ id: 'bill1', bill_number: 'B-2641', title: 'Gulf Coast Warehouse' }]);
    assert.equal(await page.locator('dialog').count(), 0);
    await changeAccess({ role: 'staff', modulePerms: { 'bills.view': true } });
    await page.locator('summary').filter({ hasText: /^KTC overhead/ }).click();
    await page.getByRole('button', { name: 'Bill', exact: true }).first().click();
    assert.equal(await page.evaluate(() => window.billOpenCalls.length), 2);
    await changeAccess({ role: 'staff', modulePerms: {} });
    await page.locator('summary').filter({ hasText: /^KTC overhead/ }).click();
    assert.equal(await page.getByRole('button', { name: 'Bill', exact: true }).count(), 0);
    assert.equal(await page.evaluate(() => window.billOpenCalls.length), 2);
    await page.evaluate(() => window.setFixtureBillCallback(false));
    await changeAccess({ role: 'super_admin', modulePerms: {} });
    await withoutFetch('Uncached cash tab', async () => { await page.getByRole('tab', { name: 'Cash Movement', exact: true }).click(); await waitNoReport(); });
    await refreshReport();
    const sourceDrill = page.getByRole('region', { name: 'Source drilldown', exact: true });
    assert.equal(await sourceDrill.locator('summary').filter({ hasText: /^RTM funding/ }).count(), 0);
    await sourceDrill.locator('summary').filter({ hasText: /^Supplier bills/ }).click();
    await sourceDrill.locator('details[open]').getByText('Category explanation; same bank movement').waitFor();
    assert.equal(await sourceDrill.locator('summary').filter({ hasText: /^Unallocated bank payment/ }).count(), 1);
    await page.getByRole('region', { name: 'Bank split allocations', exact: true }).locator('summary').filter({ hasText: /split-invalid/ }).click();
    await page.getByText('The parent bank amount remains in category totals; this allocation is not used.', { exact: true }).waitFor();
    await page.locator('summary').filter({ hasText: /^RTM \/ / }).click();
    await page.getByText('Returned funding', { exact: true }).waitFor();
    const cashDownloadEvent = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export CSV', exact: true }).click();
    const cashDownload = await cashDownloadEvent;
    await cashDownload.saveAs(path.join(output, 'cash-export.csv'));
    const cashCsv = fs.readFileSync(path.join(output, 'cash-export.csv'), 'utf8');
    for (const value of ['category_presentation_not_additional_movement', 'split_detail_not_additional_payment', 'refunded_cents', 'presentation_only']) assert(cashCsv.includes(value), 'Cash CSV missing ' + value);
    await page.screenshot({ path: path.join(output, 'desktop-cash.png'), fullPage: true });
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await page.evaluate(() => window.scrollTo(0, 0));
      await checkLayout('Mobile cash ' + width);
      await page.screenshot({ path: path.join(output, 'mobile-cash-' + width + '.png'), fullPage: true });
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await withoutFetch('Cached profitability tab', () => page.getByRole('tab', { name: 'Profitability', exact: true }).click()); await loaded();
    await withoutFetch('NextTrade expense option', () => page.getByLabel('Include NextTrade expenses', { exact: true }).uncheck()); await refreshReport();
    await page.locator('summary').filter({ hasText: /^Operating checking/ }).click();
    await checkLayout('Mobile profitability');
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: path.join(output, 'mobile-profitability.png'), fullPage: true });
    const countBeforeEvent = requests.length;
    await page.evaluate(() => window.dispatchEvent(new Event('nt-ktc-expenses-changed')));
    await page.getByText(/Source records changed. Displayed amounts/).waitFor();
    assert.equal(requests.length, countBeforeEvent);
    await refreshReport();
    assert.equal(requests.length, countBeforeEvent + 1);
    await withoutFetch('Previously cached filters stay stale', () => page.getByLabel('Include NextTrade expenses', { exact: true }).check());
    await page.getByText(/Source records changed. Displayed amounts/).waitFor();
    await withoutFetch('Returning to refreshed filters clears their stale warning', () => page.getByLabel('Include NextTrade expenses', { exact: true }).uncheck());
    await page.getByText(/Source records changed. Displayed amounts/).waitFor({ state: 'detached' });
    await page.evaluate(() => window.setFixtureActive(false));
    await page.locator('section[aria-label="Profitability and Cash Flow"]').waitFor({ state: 'hidden' });
    const countInactive = requests.length;
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForTimeout(100);
    assert.equal(requests.length, countInactive);
    await page.evaluate(() => window.setFixtureActive(true)); await loaded();
    assert.equal(requests.length, countInactive);
    const countBeforePoll = requests.length;
    await page.clock.fastForward(180000);
    await page.evaluate(() => { window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange')); });
    assert.equal(requests.length, countBeforePoll);
    let releaseReport;
    holdReport = new Promise(resolve => { releaseReport = resolve; });
    const pendingReport = page.waitForRequest(request => request.url().endsWith('/api/accounting/profitability-cash-flow'));
    await startRefresh();
    await pendingReport;
    await page.getByRole('status').filter({ hasText: 'Refreshing report...' }).waitFor();
    await page.evaluate(() => window.dispatchEvent(new Event('nt-ktc-expenses-changed')));
    assert(await page.getByRole('button', { name: 'Refresh report', exact: true }).isDisabled());
    holdReport = null; releaseReport();
    await loaded();
    await page.getByText(/Source records changed. Displayed amounts/).waitFor();
    assert(!(await page.getByRole('button', { name: 'Refresh report', exact: true }).isDisabled()));
    await refreshReport();
    await page.getByText(/Source records changed. Displayed amounts/).waitFor({ state: 'detached' });

    drillFixture = structuredClone(partialProfitFixture);
    drillFixture.settings.includeNexttradeSales = true;
    drillFixture.profitability.rows.forEach(row => { row.release = ''; });
    drillFixture.profitability.rows.push({ id: 'nt-no-release', sourceId: 'nt-no-release', sourceType: 'nexttrade_invoice_line',
      company: 'NEXTTRADE', category: 'nexttrade_sales', currency: 'USD', date: '2026-11-18', month: '2026-11',
      included: true, ref: 'NT-UNASSIGNED', who: 'NextTrade customer', cents: 500, signed_cents: 500 });
    drillFixture.profitability.totals.nexttrade_sales_cents = 500;
    drillFixture.profitability.totals.total_sales_cents += 500;
    await reloadReport();
    await page.getByRole('button', { name: 'Total sales breakdown', exact: true }).click();
    await page.getByRole('button', { name: '+ Goods sales', exact: true }).click();
    await page.getByLabel('Breakdown grouping', { exact: true }).selectOption('shipment');
    const mixedDetail = page.getByRole('region', { name: 'Selected total breakdown', exact: true });
    await mixedDetail.getByRole('button', { name: 'Invoice INV-2026-184', exact: true }).waitFor();
    const mixedSource = page.getByRole('region', { name: 'Source drilldown', exact: true });
    await mixedSource.locator('summary').filter({ hasText: /^No shipment supplied/ }).click();
    await mixedSource.getByText('NT-UNASSIGNED', { exact: true }).waitFor();
    assert.match(await mixedSource.innerText(), /\$5\.00/);
    console.log('PASS mixed shipment group preserves imported Nextrade contributions alongside KTC shipment summaries');
    drillFixture = structuredClone(partialProfitFixture);
    const linkedCost = drillFixture.profitability.rows.find(row => row.category === 'base_cost' && row.line_id === 'known');
    linkedCost.description = 'Fixture fabric';
    linkedCost.bill_ids = ['cost-bill-1', 'cost-bill-2'];
    linkedCost.unit_cost = 0.4;
    linkedCost.unit_cost_unit = 'lb';
    linkedCost.cost_correction = { rate: 0.4, rate_editable: true, updated_at: '2026-12-03T12:00:00Z' };
    linkedCost.cost_evidence = { method: 'window', allocation_kind: 'purchase_average', pool_cost_cents: 8000, pool_weight_lb: 200,
      rate_per_lb: .4, weight_lb: 100, allocated_cents: 4000, bills: linkedCost.bill_ids.map((bill_id, index) => ({ bill_id, bill_number: String(index + 1), amount_cents: 4000, weight_lb: 100, review_status: 'validated' })) };
    linkedCost.bill_review_status = 'unreviewed';
    linkedCost.cost_evidence.bills[0].review_status = 'unreviewed';
    drillFixture.profitability.totals.unreviewed_bill_cost_cents = 4000;
    drillFixture.monthly[0].profitability.unreviewed_bill_cost_cents = 4000;
    await page.setViewportSize({ width: 1440, height: 1000 });
    await reloadReport();
    await page.evaluate(() => window.setFixtureBillCallback(true));
    const beforeReview = requests.length;
    await page.getByRole('button', { name: 'Costs awaiting bill review breakdown', exact: true }).click();
    const pendingDetail = page.getByRole('region', { name: 'Selected total breakdown', exact: true });
    await pendingDetail.getByText('Source subtotal: $40.00 / Reconciles to the supplied total or known subtotal', { exact: true }).waitFor();
    assert.equal(await pendingDetail.getByRole('button', { name: 'Open bill to review 1', exact: true }).count(), 1);
    assert.equal(await pendingDetail.getByRole('button', { name: 'Open bill to review 2', exact: true }).count(), 0, 'Validated bills must not appear as needing review');
    await pendingDetail.getByRole('button', { name: 'Open bill to review 1', exact: true }).click();
    assert.deepEqual(await page.evaluate(() => { const { id, bill_number, section } = window.billOpenCalls.at(-1); return { id, bill_number, section }; }), { id: 'cost-bill-1', bill_number: '1', section: 'bill_validate' });
    await page.evaluate(() => window.setFixtureActive(false));
    await page.evaluate(() => window.dispatchEvent(new Event('nt-ktc-expenses-changed')));
    await page.evaluate(() => window.setFixtureActive(true));
    await pendingDetail.waitFor();
    assert.equal(requests.length, beforeReview, 'Returning from a changed bill must keep the breakdown and never refresh');
    await refreshReport();
    assert.equal(requests.length, beforeReview + 1);
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.screenshot({ path: path.join(output, `pending-bill-review-${width}.png`), fullPage: true });
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.evaluate(() => { window.billOpenCalls = []; });
    console.log('PASS pending bill contribution, validation action, exact bill target, preserved breakdown and manual-only return refresh');
    await page.getByRole('button', { name: 'Product profit breakdown', exact: true }).click();
    const breakdown = page.getByRole('region', { name: 'Selected total breakdown', exact: true });
    await breakdown.getByText('Source subtotal: $60.00 / Reconciles to the supplied total or known subtotal', { exact: true }).waitFor();
    await breakdown.locator('summary').filter({ hasText: /^INV-2026-184/ }).click();
    await breakdown.locator('summary').filter({ hasText: /^Product cost/ }).click();
    await breakdown.getByRole('button', { name: 'Invoice INV-2026-184', exact: true }).waitFor();
    await breakdown.getByText('Estimated - purchase average', { exact: false }).first().waitFor();
    await breakdown.getByRole('button', { name: 'Bill 2', exact: true }).click();
    assert.deepEqual(await page.evaluate(() => window.billOpenCalls.map(call => ({ id: call.id, bill_number: call.bill_number }))), [{ id: 'cost-bill-2', bill_number: '2' }]);
    await breakdown.locator('summary').filter({ hasText: /^Unknown amounts/ }).click();
    await breakdown.getByText('Not available', { exact: true }).first().waitFor();
    await breakdown.getByText('Incomplete evidence; outside known subtotal').first().waitFor();
    await page.screenshot({ path: path.join(output, 'partial-product-profit.png'), fullPage: true });
    const correctionRequests = [];
    await page.route('**/api/accounting/profitability', async route => {
      correctionRequests.push(route.request().postDataJSON());
      await route.fulfill({ json: { ok: true } });
    });
    const beforeCorrection = requests.length;
    await breakdown.getByRole('button', { name: 'Edit product and cost', exact: true }).click();
    // Max 4 Dec: the editor is readable — cost first, current cost shown, live preview, plain-number check.
    await breakdown.getByRole('heading', { name: 'Edit product and cost', exact: true }).waitFor();
    await breakdown.getByText(/^Cost per unit now: /).waitFor();
    await breakdown.getByLabel('Entered cost (USD/lb)', { exact: true }).fill('0,42');
    await breakdown.getByRole('button', { name: 'Save correction', exact: true }).click();
    await breakdown.getByText(/^Enter the cost as a plain number/).waitFor();
    assert.equal(correctionRequests.length, 0, 'A cost that is not a plain number is never sent');
    await breakdown.getByLabel('Entered cost (USD/lb)', { exact: true }).fill('0.42');
    await breakdown.getByText(/^New product cost: .* × \$0\.42\/lb = /).waitFor();
    const editorColours = await breakdown.getByLabel('Entered cost (USD/lb)', { exact: true }).evaluate(input => {
      const style = getComputedStyle(input); return { color: style.color, background: style.backgroundColor };
    });
    assert.deepEqual(editorColours, { color: 'rgb(32, 40, 43)', background: 'rgb(255, 255, 255)' }, 'Cost input is dark text on white');
    // A saved cost reloads the report once, straight away (as category saves do), so the new cost per unit shows.
    const recalculatedCost = page.waitForResponse(response => response.url().endsWith('/api/accounting/profitability-cash-flow'));
    manualRefreshes++;
    await breakdown.getByRole('button', { name: 'Save correction', exact: true }).click();
    await breakdown.getByText('Correction saved.', { exact: true }).waitFor();
    await recalculatedCost; await loaded();
    await page.getByText(/Source records changed. Displayed amounts/).waitFor({ state: 'detached' });
    assert.equal(correctionRequests.length, 1);
    assert.equal(correctionRequests[0].rate, '0.42');
    assert.equal(requests.length, beforeCorrection + 1, 'Product correction refreshes the report exactly once');
    console.log('PASS merged product correction: readable editor, number check, one save and one automatic refresh');
    await page.getByLabel('All monthly columns', { exact: true }).check();
    await page.getByRole('button', { name: '2026-11 Transport profit breakdown', exact: true }).click();
    await breakdown.getByText('Source subtotal: $20.00 / Reconciles to the supplied total or known subtotal', { exact: true }).waitFor();
    await changeAccess({ role: 'staff', modulePerms: { 'bills.view': true } });
    await page.getByRole('button', { name: 'Product profit breakdown', exact: true }).click();
    await breakdown.locator('summary').filter({ hasText: /^INV-2026-184/ }).click();
    await breakdown.locator('summary').filter({ hasText: /^Product cost/ }).click();
    assert.equal(await breakdown.getByRole('button', { name: 'Invoice INV-2026-184', exact: true }).count(), 0);
    await breakdown.getByRole('button', { name: 'Bill 1', exact: true }).click();
    assert.equal(await page.evaluate(() => window.billOpenCalls.at(-1).id), 'cost-bill-1');

    const categoryRequests = [];
    let categoryMode = 'success', holdCategory = null;
    await page.route(/\/api\/accounting\/(expense-rules|company-books|bills)$/, async route => {
      const body = route.request().postDataJSON();
      if (body.action === 'mapping') return route.fulfill({ json: { ok: true, rows: [{ key: 'internet', ktc_category: null }],
        ktc_categories: [{ key: 'utilities', label: 'Utilities', active: true, kind: 'expense' }] } });
      if (['list', 'categories'].includes(body.action)) return route.fulfill({ json: { ok: true, categories: [
        { key: 'rent', label: 'Rent', active: true, kind: 'expense' }, { key: 'utilities', label: 'Utilities', active: true, kind: 'expense' },
        { key: 'interest', label: 'Interest', active: true, kind: 'other_income' },
        { key: 'inactive', label: 'Inactive', active: false, kind: 'expense' },
      ] } });
      categoryRequests.push(body);
      if (holdCategory) await holdCategory;
      if (categoryMode === 'conflict') return route.fulfill({ status: 409, json: { ok: false, error: 'The category changed. Refresh the report and try again.' } });
      return route.fulfill({ json: { ok: true, category: body.category || body.payload?.category, updated: categoryMode === 'unconfirmed' ? 0 : 1,
        saved: 1, results: [{ id: body.ids?.[0], ok: true, skipped: categoryMode === 'unconfirmed' }] } });
    });
    drillFixture = report({ include_ktc: true, date_from: '2026-11-01', date_to: '2026-11-30' });
    drillFixture.profitability.rows = [
      row('bill1', 'rent', -100, { bill_category: 'rent' }),
      row('bank1', 'rent', -100, { sourceType: 'bank_expense', bill_id: null, classification: 'rent' }),
      row('nt1', 'rent', -100, { sourceType: 'nexttrade_expense', company: 'NextTrade', source_transaction_id: 'nt1', nextrade_category: 'rent' }),
    ];
    const editor = page.getByRole('dialog', { name: 'Edit source category', exact: true });
    const openEditor = async index => {
      await reloadReport();
      await page.getByRole('region', { name: 'Source drilldown', exact: true }).locator('summary').filter({ hasText: /^Rent/ }).click();
      await page.getByRole('button', { name: 'Edit category', exact: true }).nth(index).click();
      await editor.getByRole('option', { name: 'Utilities', exact: true }).waitFor({ state: 'attached' });
      assert.equal(await editor.getByRole('option', { name: 'Inactive', exact: true }).count(), 0);
      await editor.getByLabel('Source category', { exact: true }).selectOption('utilities');
    };
    await openEditor(0);
    await page.evaluate(() => window.dispatchEvent(new Event('nt-ktc-expenses-changed')));
    assert(await editor.getByRole('button', { name: 'Save category', exact: true }).isDisabled());
    assert.equal(categoryRequests.length, 0);
    await editor.getByRole('button', { name: 'Close category editor', exact: true }).click();
    const staleEdit = page.getByRole('region', { name: 'Source drilldown', exact: true }).getByRole('button', { name: 'Refresh to edit category' }).first();
    await refreshReport(staleEdit);
    await editor.waitFor({ state: 'visible' });
    await editor.getByRole('button', { name: 'Close category editor', exact: true }).click();

    for (const index of [0, 1, 2]) {
      await openEditor(index);
      let releaseCategory;
      holdCategory = new Promise(resolve => { releaseCategory = resolve; });
      const beforeSave = categoryRequests.length;
      const reportsBeforeSave = requests.length;
      const saveStarted = page.waitForRequest(request => /\/(bills|expense-rules|company-books)$/.test(request.url()) && !['list', 'categories'].includes(request.postDataJSON().action));
      await editor.getByRole('button', { name: 'Save category', exact: true }).click();
      await saveStarted;
      await editor.locator('form').evaluate(form => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
      await page.keyboard.press('Escape');
      assert(await editor.isVisible(), 'Escape cannot dismiss an in-flight save');
      assert.equal(categoryRequests.length, beforeSave + 1, 'Only one save in flight');
      const body = categoryRequests.at(-1);
      assert.equal(body.user_id, 'fixture-user');
      if (index === 0) assert.equal(body.expected_category, 'rent');
      if (index === 1) assert.deepEqual(body.payload, { ids: ['bank1'], classification: 'utilities', expected_category: 'rent', single_pick: true, report_pick: true });
      if (index === 2) { assert.equal(body.expected_category, 'rent'); assert.equal(body.learn, false); assert.deepEqual(body.ids, ['nt1']); }
      const recalculated = page.waitForResponse(response => response.url().endsWith('/api/accounting/profitability-cash-flow'));
      manualRefreshes++;
      holdCategory = null; releaseCategory();
      await editor.waitFor({ state: 'detached' }); await loaded();
      await recalculated;
      await page.getByText(/Source records changed. Displayed amounts/).waitFor({ state: 'detached' });
      assert.equal(requests.length, reportsBeforeSave + 1, 'Category saves refresh the report exactly once');
    }
    for (const [index, failure] of [[0, 'conflict'], [1, 'unconfirmed'], [2, 'unconfirmed']]) {
      categoryMode = failure;
      await openEditor(index);
      await editor.getByRole('button', { name: 'Save category', exact: true }).click();
      await editor.getByRole('alert').waitFor();
      assert(await editor.getByRole('button', { name: 'Save category', exact: true }).isDisabled());
      if (index === 0) {
        await page.setViewportSize({ width: 320, height: 844 });
        const bounds = await editor.boundingBox();
        assert(bounds.x >= 0 && bounds.x + bounds.width <= 320);
        await page.screenshot({ path: path.join(output, 'mobile-category-conflict.png'), fullPage: true });
      }
      await editor.getByRole('button', { name: 'Close category editor', exact: true }).click();
    }
    categoryMode = 'success';
    drillFixture.profitability.rows.push(
      row('spectrum-bill', 'uncategorized', -19342, { bill_id: 'spectrum-shared', bill_category: null, linked_nexttrade_bill: true, included: false }),
      row('spectrum-source', 'utilities', -19342, { sourceType: 'nexttrade_expense', company: 'NextTrade', bill_id: 'spectrum-shared',
        source_transaction_id: 'spectrum-tx', nextrade_category: 'internet', nextrade_category_label: 'Internet', ktc_mapped_category: null }));
    await reloadReport();
    await sourceDrill.locator('summary').filter({ hasText: /^Uncategorized/ }).click();
    await sourceDrill.getByText('KTC category mapping required for NextTrade: Internet.').waitFor();
    await sourceDrill.getByRole('button', { name: 'Set KTC category mapping' }).click();
    const mappingEditor = page.getByRole('dialog', { name: 'Set KTC category mapping' });
    await mappingEditor.getByLabel('Source category').selectOption('utilities');
    const mappingReload = page.waitForResponse(response => response.url().endsWith('/api/accounting/profitability-cash-flow'));
    manualRefreshes++;
    await mappingEditor.getByRole('button', { name: 'Save KTC mapping' }).click();
    await mappingEditor.waitFor({ state: 'detached' });
    await mappingReload;
    await loaded();
    assert.deepEqual(categoryRequests.at(-1), { action: 'save_mapping', company: 'nextrade', category_key: 'internet', ktc_category: 'utilities', user_id: 'fixture-user' });
    drillFixture.cash.splitGroups = [
      { id: 'split-deposit', valid: true, rows: [row('receipt-split', 'uncategorized', 1069079, { sourceType: 'bank_split', bank_id: 'split-deposit', bank_split_category: null })] },
      { id: 'split-payment', valid: true, rows: [row('payment-split', 'rent', -5000, { sourceType: 'bank_split', bank_id: 'split-payment', bank_split_category: 'rent' })] },
    ];
    for (const [view, bankId, splitId, category, expected] of [
      ['Cash Movement', 'split-deposit', 'receipt-split', 'interest', null],
      ['Profitability', 'split-payment', 'payment-split', 'utilities', 'rent'],
    ]) {
      await reloadReport();
      await page.getByRole('tab', { name: view, exact: true }).click();
      if (view === 'Cash Movement') await refreshReport();
      const splits = page.getByRole('region', { name: 'Bank split allocations', exact: true });
      const summary = splits.locator('summary').filter({ hasText: bankId });
      const group = summary.locator('..');
      await summary.click();
      await group.getByRole('button', { name: 'Edit category', exact: true }).click();
      await editor.getByLabel('Source category', { exact: true }).selectOption(category);
      const splitReload = page.waitForResponse(response => response.url().endsWith('/api/accounting/profitability-cash-flow'));
      manualRefreshes++;
      await editor.getByRole('button', { name: 'Save category', exact: true }).click();
      await editor.waitFor({ state: 'detached' });
      await splitReload;
      await loaded();
      assert.equal(categoryRequests.at(-1).action, 'set_split_category');
      assert.deepEqual(categoryRequests.at(-1).payload, { split_id: splitId, bank_id: bankId, category, expected_category: expected });
    }
    console.log('PASS browser regressions: in-flight invalidation, partial profits, linked bills, category stale/conflict/unconfirmed saves and duplicate-submit guard');
    await testExpenseControls();

    drillFixture = rtmReport;
    await page.setViewportSize({ width: 1440, height: 1000 });
    await reloadReport();
    await page.evaluate(() => { window.setFixtureBillCallback(true); window.setFixtureBillNavigation(true); });
    const rtmWire = page.locator('#profitability-wire-wire-rtm');
    const rtmSummary = rtmWire.locator(':scope > summary');
    const pendingBill = rtmWire.getByRole('row').filter({ hasText: 'RTM-PENDING-1' });
    const paidBill = rtmWire.getByRole('row').filter({ hasText: 'RTM-VALIDATED-2' });
    const incompleteWire = page.locator('#profitability-wire-wire-rtm-incomplete');
    const sourceFees = sourceDrill.locator(':scope > details').filter({ has: page.locator('summary').filter({ hasText: /^Professional Fees/ }) });
    const reportRoot = page.locator('section[aria-label="Profitability and Cash Flow"]');
    const fixtureBill = page.getByRole('region', { name: 'Fixture bill destination', exact: true });
    for (const width of [1440, 390, 320]) {
      await withoutFetch('RTM viewport ' + width, () => page.setViewportSize({ width, height: width === 1440 ? 1000 : 844 }));
      if (await rtmWire.getAttribute('open') !== null) await withoutFetch('Collapse RTM wire', () => rtmSummary.click());
      if (await sourceFees.getAttribute('open') === null) await withoutFetch('Expand RTM source rows', () => sourceFees.locator(':scope > summary').click());
      const fundingSource = sourceFees.getByRole('row').filter({ hasText: 'RTM-PENDING-1' });
      await withoutFetch('RTM wire destination ' + width, () => fundingSource.getByRole('button', { name: 'RTM wire', exact: true }).click());
      assert.notEqual(await rtmWire.getAttribute('open'), null, 'Wire link expands its exact destination');
      assert(await rtmSummary.evaluate(el => document.activeElement === el), 'Wire summary receives keyboard focus');
      const summaryBox = await rtmSummary.boundingBox();
      assert(summaryBox.y >= -1 && summaryBox.y < 100, 'Wire destination scrolls into view');
      for (const [label, amount] of [
        ['Original KTC transfer', '$10,000.00'], ['Represented cost within funding', '$5,500.00'],
        ['Deduction for bills awaiting validation', '$3,000.00'], ['Reduction from validated linked bills', '$2,500.00'],
        ['Remaining provisional Professional Fees', '$3,900.00'], ['Posted bill payments', '$4,000.00'],
        ['Two signatures, payment pending', '$4,500.00'], ['Recorded fee', '$100.00'], ['Returned funding', '$500.00'],
        ['Funding difference after payments, approvals, fees and returns', '$900.00'],
      ]) {
        const value = rtmWire.locator('.wireTotals > div').filter({ has: page.getByText(label, { exact: true }) }).locator('dd');
        assert((await value.innerText()).startsWith(amount), width + ': ' + label);
      }
      for (const text of ['Full bill $6,000.00', 'Pending-validation deduction: $3,000.00',
        'Funding not represented by costs: $1,500.00', 'Bill unfunded portion: $1,500.00',
        'Cost coverage: partial', 'Validation: no eligible validated bill link',
        'Two signatures; payment pending. Signatures do not prove bank settlement.']) {
        assert((await pendingBill.innerText()).includes(text), width + ': ' + text);
      }
      for (const text of ['Validated deduction: $2,500.00', 'Bill unfunded portion: $500.00',
        'Validation: active, validated, undisputed bill link', 'Recorded payment date 2026-11-20',
        'Posted payment allocation; bank settlement is separate evidence.']) {
        assert((await paidBill.innerText()).includes(text), width + ': ' + text);
      }
      assert.equal(await rtmWire.getByText('UNRELATED-BILL', { exact: true }).count(), 0);
      assert.equal(await rtmWire.getByRole('button', { name: 'Bill', exact: true }).count(), 2);
      assert(!(await rtmWire.innerText()).includes('funding stays in Professional Fees until'));
      const evidence = pendingBill.locator('details').filter({ has: page.getByText('Represented cost evidence', { exact: true }) });
      if (await evidence.getAttribute('open') === null) await withoutFetch('RTM cost evidence', () => evidence.locator(':scope > summary').click());
      for (const text of ['Inbound allowance / INV-RTM-184 (Eastern Materials) / Release 1001-267: $3,000.00',
        'Outside this period', 'Excluded by saved report selection']) {
        assert((await evidence.innerText()).includes(text));
      }
      assert(!(await evidence.innerText()).includes('fixture-order:inbound_allowance'), 'Opaque component IDs are not the primary evidence label');
      const evidenceIds = evidence.locator(':scope > div > details');
      await withoutFetch('RTM source identities', () => evidenceIds.locator('summary').click());
      assert((await evidenceIds.innerText()).includes('rtm-cost-pending'));
      assert((await evidenceIds.innerText()).includes('fixture-order:inbound_allowance'));
      await withoutFetch('Close RTM source identities', () => evidenceIds.locator('summary').click());
      const billCallsBeforeInvoice = await page.evaluate(() => window.billOpenCalls.length);
      await withoutFetch('RTM invoice evidence ' + width, async () => {
        await evidence.getByRole('button', { name: 'Invoice INV-RTM-184', exact: true }).click();
        const invoice = page.getByRole('region', { name: 'Fixture invoice destination', exact: true });
        await invoice.waitFor();
        assert.equal(await invoice.locator('[data-invoice-id]').getAttribute('data-invoice-id'), 'rtm-invoice-184');
        await invoice.getByRole('button', { name: 'Close invoice', exact: true }).click();
        await invoice.waitFor({ state: 'detached' });
      });
      assert.equal(await page.evaluate(() => window.billOpenCalls.length), billCallsBeforeInvoice, 'Invoice evidence does not open a bill');
      await checkLayout('RTM wire ' + width);
      const totalsGeometry = await rtmWire.locator('.wireTotals > div').evaluateAll(nodes => nodes.map(node => {
        const box = node.getBoundingClientRect();
        const label = node.querySelector('dt').getBoundingClientRect(), value = node.querySelector('dd').getBoundingClientRect();
        return { x: box.x, right: box.right, top: box.top, bottom: box.bottom,
          labelBottom: label.bottom, valueTop: value.top, scroll: node.scrollWidth, width: node.clientWidth };
      }));
      for (const cell of totalsGeometry) {
        assert(cell.x >= 0 && cell.right <= width + 1, 'RTM total stays inside viewport');
        assert(cell.scroll <= cell.width + 1, 'RTM total text is not clipped');
        assert(cell.labelBottom <= cell.valueTop + 1, 'RTM label does not overlap its amount');
      }
      for (let i = 0; i < totalsGeometry.length; i++) for (let j = i + 1; j < totalsGeometry.length; j++) {
        const a = totalsGeometry[i], b = totalsGeometry[j];
        assert(!(a.x < b.right - 1 && b.x < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1), 'RTM totals do not overlap');
      }
      await rtmWire.screenshot({ path: path.join(output, `rtm-wire-breakdown-${width}.png`) });
      await rtmSummary.scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(output, `rtm-wire-summary-${width}.png`) });

      const beforeNavigation = requests.length;
      const beforeTotals = await page.locator('.metrics').allInnerTexts();
      const beforeGrouping = await page.getByLabel('Group by', { exact: true }).inputValue();
      const billButton = pendingBill.getByTitle('Open bill evidence: rtm-pending-bill', { exact: true });
      await billButton.scrollIntoViewIfNeeded();
      const beforeScroll = await page.evaluate(() => scrollY);
      await withoutFetch('RTM bill navigation ' + width, () => billButton.click());
      await fixtureBill.waitFor();
      await reportRoot.waitFor({ state: 'hidden' });
      assert.deepEqual(await page.evaluate(() => window.billOpenCalls.at(-1)), {
        id: 'rtm-pending-bill', bill_number: 'RTM-PENDING-1', title: 'RTM fixture supplier',
      });
      assert.equal(await fixtureBill.locator('[data-bill-id]').getAttribute('data-bill-id'), 'rtm-pending-bill');
      await page.screenshot({ path: path.join(output, `rtm-bill-destination-${width}.png`) });
      await withoutFetch('RTM bill Back ' + width, async () => {
        await fixtureBill.getByRole('button', { name: 'Back to Profitability & Cash Flow', exact: true }).click();
        await page.clock.fastForward(100);
        await reportRoot.waitFor({ state: 'visible' });
        await fixtureBill.waitFor({ state: 'detached' });
      });
      assert.equal(await page.evaluate(() => window.billReturnEvents.at(-1).sub), 'profitability_cash_flow');
      assert(Math.abs(await page.evaluate(() => scrollY) - beforeScroll) <= 3, 'Actual Accounting Back restores scroll');
      assert.notEqual(await rtmWire.getAttribute('open'), null, 'Back preserves expanded wire');
      assert.notEqual(await evidence.getAttribute('open'), null, 'Back preserves cost evidence');
      assert.equal(await page.getByLabel('Group by', { exact: true }).inputValue(), beforeGrouping);
      assert.deepEqual(await page.locator('.metrics').allInnerTexts(), beforeTotals);
      await withoutFetch('RTM idle/focus/source-change ' + width, async () => {
        await page.clock.fastForward(180000);
        await page.evaluate(() => {
          window.dispatchEvent(new Event('focus'));
          document.dispatchEvent(new Event('visibilitychange'));
          window.dispatchEvent(new CustomEvent('nt-ktc-expenses-changed', { detail: { billId: 'rtm-pending-bill' } }));
        });
        await page.getByText(/Source records changed. Displayed amounts/).waitFor();
      });
      assert.equal(requests.length, beforeNavigation);
      assert.deepEqual(await page.locator('.metrics').allInnerTexts(), beforeTotals, 'Source-change notification leaves loaded totals unchanged');
      await refreshReport();
      assert.equal(requests.length, beforeNavigation + 1, 'Only explicit Refresh reloads after bill return');
      if (await incompleteWire.getAttribute('open') === null) await withoutFetch('Incomplete RTM disclosure', () => incompleteWire.locator(':scope > summary').click());
      assert((await incompleteWire.innerText()).includes('Incomplete or conflicting allocation evidence.'));
      assert((await incompleteWire.locator('.wireTotals > div').filter({ has: page.getByText('Remaining provisional Professional Fees', { exact: true }) }).innerText()).includes('Not available'));
      assert((await incompleteWire.locator('.wireTotals > div').filter({ has: page.getByText('Deduction for bills awaiting validation', { exact: true }) }).innerText()).includes('Not supplied / restricted'));
      assert(!(await incompleteWire.innerText()).includes('$0.00'));
      await incompleteWire.screenshot({ path: path.join(output, `rtm-wire-incomplete-${width}.png`) });
      console.log('PASS RTM ' + width + ': expansion, focused destination, source metadata, bill/Back, preserved state and manual-only refresh');
    }
    await changeAccess({ role: 'staff', modulePerms: {} });
    await withoutFetch('Read-only RTM expansion', () => rtmSummary.click());
    assert.equal(await rtmWire.getByRole('button', { name: 'Bill', exact: true }).count(), 0, 'RTM bill links require existing bill permission');
    assert.equal(await rtmWire.getByRole('button', { name: 'Invoice INV-RTM-184', exact: true }).count(), 0, 'Invoice evidence requires invoice permission');
    // Collect every viewport and screenshot before failing this separate event regression.
    const wireChangeChecks = [];
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: width === 1440 ? 1000 : 844 });
      const before = requests.length;
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('nt-ktc-expenses-changed',
        { detail: { wireChanged: true, billId: 'rtm-pending-bill' } })));
      await page.waitForTimeout(500);
      wireChangeChecks.push({ width, additionalRequests: requests.length - before });
    }
    fs.writeFileSync(path.join(output, 'rtm-observations.json'), JSON.stringify({ wireChangeChecks,
      screenshots: fs.readdirSync(output).filter(name => name.startsWith('rtm-') && name.endsWith('.png')) }, null, 2));
    assert.deepEqual(wireChangeChecks, [1440, 390, 320].map(width => ({ width, additionalRequests: 0 })),
      'Wire-change notifications must mark reports stale without automatic requests');
    assert.deepEqual(externalRequests, [], 'Harness makes no external network requests');
    assert.deepEqual(errors, []);
    assert.equal(requests.length, manualRefreshes, 'Only a report action or successful category save reloads the report');
    fs.writeFileSync(path.join(output, 'rtm-results.json'), JSON.stringify({ passed: true, viewports: [1440, 390, 320],
      screenshots: fs.readdirSync(output).filter(name => name.startsWith('rtm-') && name.endsWith('.png')),
      externalRequests, browserErrors: errors, checks: ['Exact supplied RTM amounts and bill statuses',
        'Related bill evidence only', 'Wire expansion, scroll and keyboard focus',
        'Actual Accounting navigation and Back handlers with mock bill destination',
        'Preserved disclosure, report totals, grouping and scroll', 'No idle, focus, source-change or return refresh',
        'One explicit refresh after each return', 'Incomplete values never shown as zero', 'Bill permission guard',
        'Responsive totals without clipping or overlap'],
      liveOnly: ['Authenticated report evidence assembly and row redaction', 'Actual BillsTab, private documents and saved bill validation', 'Bank settlement evidence'] }, null, 2));
    fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ passed: true, screenshots: fs.readdirSync(output).filter(name => name.endsWith('.png')), requests: requests.length, tests: ['AccountingTab bill target, labels, Back restoration and existing origin compatibility', 'desktop/mobile 1440/390/320 layout', 'no page overflow or overlapping totals', 'authenticated POST', 'per-view inclusion preferences', 'NextTrade sales independent of expense toggle', 'grouping does not refetch', 'CSV download and injection escaping', '503 stale preservation', '401 erases report and disables export', 'read-only BillPeek fallback and Escape', 'bill workflow callback receives exact target without modal', 'bill callback requires existing bill permissions', 'wire refunds', 'engine category rows substitute bank parents', 'valid/invalid split explanations', 'cash CSV explicitly separates explanation rows', 'expense-change manual reload', 'in-flight invalidation survives older response', 'inactive cleanup and resume', 'no automatic polling or focus refresh', '300 internal coverage keys suppressed', 'eight elimination toggle combinations', 'known partial monthly/full-period product and shipping profits', 'cost bill links independent of invoice permissions', 'category duplicate-submit and in-flight dismissal guards', 'category expected bill category and no-rule-learning payloads', 'category stale/conflict/unconfirmed saves require refresh', 'no browser page errors'] }, null, 2));
    console.log('PASS: browser interaction suite. Screenshots and CSV: ' + output);
  } catch (error) {
    if (page && !page.isClosed()) {
      await page.screenshot({ path: path.join(output, 'failure.png'), fullPage: true }).catch(() => {});
      fs.writeFileSync(path.join(output, 'failure.txt'), String(error.stack || error));
    }
    throw error;
  } finally {
    try { if (browser) await browser.close(); }
    finally { await new Promise(resolve => server.close(resolve)); }
    console.log('Closed fixture browser and localhost server.');
  }
})().catch(error => { console.error(error); process.exitCode = 1; });



// Isolated component/browser regression. Run: node scripts/test-profitability-cash-ui.js
// Optional: PLAYWRIGHT_MODULE_PATH, PLAYWRIGHT_EXECUTABLE_PATH, PCF_UI_QA_OUTPUT.
// Serves real component/Hub CSS from an ephemeral localhost server, intercepts all report
// responses, and writes screenshots/CSV/results only to a temporary artifact directory.
// InvoicePeek is stubbed (its authenticated data access belongs to integration QA).
// BillPeek and hubFetch are real. No app route, credentials, database or import is used.
const fs = require('fs');
const path = require('path');
const http = require('http');
const assert = require('assert/strict');
const { createRequire } = require('module');
const repo = path.resolve(__dirname, '..');
const req = createRequire(path.join(repo, 'package.json'));
const babel = req('next/dist/compiled/babel/core');
let playwright;
try { playwright = process.env.PLAYWRIGHT_MODULE_PATH ? require(process.env.PLAYWRIGHT_MODULE_PATH) : req('playwright'); }
catch { throw new Error('Playwright is required. Set PLAYWRIGHT_MODULE_PATH to the installed package directory. No packages are installed by this test.'); }
const { chromium } = playwright;
const output = process.env.PCF_UI_QA_OUTPUT || fs.mkdtempSync(path.join(require('os').tmpdir(), 'profitability-cash-ui-'));
fs.mkdirSync(output, { recursive: true });
function read(file) { return fs.readFileSync(path.join(repo, file), 'utf8'); }
function compile(file) {
  return babel.transformSync(read(file), { babelrc: false, configFile: false, presets: [req('next/dist/compiled/babel/preset-react')], plugins: [req('next/dist/compiled/babel/plugin-transform-modules-commonjs')] }).code;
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
  const destination = () => vm.runInContext(declaration('feedBill') + declaration('profitabilityBill') + `(${billProps})`, context);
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
}
verifyAccountingBillBridge();
const pTotals = { revenue_cents: 24850000, shipment_cost_cents: 18235000, confirmed_cost_cents: 17895000, shipment_profit_cents: 6615000, operating_expenses_cents: null, known_operating_expenses_cents: 1240000, nexttrade_sales_cents: 0, nexttrade_expenses_cents: 0, operating_result_cents: null, known_operating_result_cents: 5375000, estimated_cost_cents: 340000, missing_cost_count: 2, provisional: true };
pTotals.goods_revenue_cents = 22000000;
pTotals.transport_revenue_cents = 2850000;
const cTotals = { bank_receipts_cents: 22500000, bank_payments_cents: 17800000, bank_net_cents: 4700000, opening_cash_cents: null, closing_cash_cents: null, card_activity_cents: 126000, nexttrade_receipts_cents: 0, nexttrade_payments_cents: 0, management_net_cents: 4700000 };
const row = (id, category, cents, extra = {}) => ({ id, sourceId: id, sourceType: 'vendor_bill', date: '2026-11-18', month: '2026-11', currency: 'USD', company: 'KTC', category, label: 'Reviewed warehouse services', cents: Math.abs(cents), signed_cents: cents, included: true, status: 'reviewed_bill', who: 'Gulf Coast Warehouse', ref: 'B-2641', bill_id: id, ...extra });
function report(options) {
  const profit = { ...pTotals, known_operating_result_cents: options.include_ktc ? 5375000 : 6615000, operating_expenses_cents: options.include_ktc ? null : 0, nexttrade_expenses_cents: options.include_nexttrade ? 90000 : 0, nexttrade_sales_cents: options.include_nexttrade_sales ? 150000 : 0 };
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

(async () => {
  const source = read('src/components/ProfitabilityCashFlowTab.jsx');
  const css = read('src/components/ProfitabilityCashFlowTab.module.css');
  const styles = Object.fromEntries([...css.matchAll(/\.([a-zA-Z][\w-]*)/g)].map(m => [m[1], m[1]]));
  const globalTree = req('postcss').parse(read('src/app/globals.css'));
  globalTree.walkAtRules('import', rule => rule.remove());
  const globalCss = (await req('postcss')([req('tailwindcss')({ content: [{ raw: source, extension: 'jsx' }, { raw: read('src/components/BillPeek.jsx'), extension: 'jsx' }], theme: { extend: {} }, plugins: [] })]).process(globalTree, { from: undefined })).css;
  const script = `const modules={};function define(name,fn){const exports={};fn(require,exports);modules[name]=exports;}function require(name){if(name==='react')return React;if(name==='react-dom')return ReactDOM;if(name==='lucide-react')return LucideReact;if(name.endsWith('.module.css'))return ${JSON.stringify(styles)};if(name==='../lib/supabase'||name==='./supabase')return {supabase:{auth:{getSession:async()=>({data:{session:{access_token:'fixture-bearer'}}})}}};if(name==='./InvoicePeek')return {default:()=>null,__esModule:true};if(modules[name])return modules[name];throw Error('Missing module '+name);}
  define('../lib/hub-fetch',function(require,exports){${compile('src/lib/hub-fetch.js')}});
  define('../lib/expense-report-events',function(require,exports){${compile('src/lib/expense-report-events.js')}});
  define('./BillPeek',function(require,exports){${compile('src/components/BillPeek.jsx')}});
  define('component',function(require,exports){${compile('src/components/ProfitabilityCashFlowTab.jsx')}});
  window.billOpenCalls=[];
  function App(){
    const [active,setActive]=React.useState(true);
    const [billCallback,setBillCallback]=React.useState(false);
    const [access,setAccess]=React.useState({role:'super_admin',modulePerms:{}});
    window.setFixtureActive=setActive;
    window.setFixtureBillCallback=setBillCallback;
    window.setFixtureAccess=setAccess;
    return React.createElement(modules.component.default,{userProfile:{id:'fixture-user',role:access.role},modulePerms:access.modulePerms,active,onOpenBill:billCallback?target=>window.billOpenCalls.push(target):undefined});
  }ReactDOM.createRoot(document.getElementById('app')).render(React.createElement(App));`;
  const assets = { '/react.js': fs.readFileSync(path.join(path.dirname(req.resolve('react/package.json')), 'umd/react.development.js')), '/react-dom.js': fs.readFileSync(path.join(path.dirname(req.resolve('react-dom/package.json')), 'umd/react-dom.development.js')), '/lucide.js': fs.readFileSync(path.join(path.dirname(req.resolve('lucide-react/package.json')), 'dist/umd/lucide-react.js')), '/app.js': script, '/style.css': globalCss + '\n' + css + '\nbody{margin:0;font-family:Arial,sans-serif}.fixture-header{height:48px;padding:12px 24px;color:#dde4e5;font-size:14px}.fixture-main{margin:0 24px 24px}@media(max-width:600px){.fixture-header{padding:12px}.fixture-main{margin:0 8px 8px}}' };
  const server = http.createServer((request, response) => {
    if (assets[request.url]) { response.setHeader('Content-Type', request.url.endsWith('.css') ? 'text/css' : 'text/javascript'); response.end(assets[request.url]); }
    else if (request.url === '/') { response.setHeader('Content-Type', 'text/html'); response.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><header class="fixture-header">Hub / Accounting <span style="float:right;font-size:12px">UI verification fixture</span></header><main class="fixture-main" id="app"></main><script src="/react.js"></script><script>window.react=React;</script><script src="/react-dom.js"></script><script src="/lucide.js"></script><script src="/app.js"></script></body></html>'); }
    else { response.statusCode = 404; response.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  console.log('Fixture server: http://127.0.0.1:' + port);
  let browser;
  try {
    const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
    const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH || (process.platform === 'win32' && fs.existsSync(edge) ? edge : undefined);
    browser = await chromium.launch({ executablePath, headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
    const errors = [], requests = [];
    page.on('pageerror', error => { errors.push(error.message); console.error('Browser:', error.message); });
    let mode = 'success';
    await page.route('**/api/accounting/profitability-cash-flow', async route => {
      const request = route.request();
      const options = request.postDataJSON();
      requests.push({ options, method: request.method(), authorization: request.headers().authorization });
      const payload = mode === 'success' ? { ok: true, report: report(options) } : { ok: false, error: mode === '401' ? 'Session expired. Sign in again.' : 'One source is temporarily unavailable.' };
      await route.fulfill({ status: mode === 'success' ? 200 : mode === '401' ? 401 : 503, contentType: 'application/json', body: JSON.stringify(payload) });
    });
    const loaded = async () => { await page.getByRole('status').filter({ hasText: 'Report loaded' }).waitFor(); };
    const changeAccess = async access => {
      const refreshed = page.waitForResponse(response => response.url().endsWith('/api/accounting/profitability-cash-flow'));
      await page.evaluate(value => window.setFixtureAccess(value), access);
      await refreshed;
      await loaded();
    };
    await page.clock.install();
    await page.goto('http://127.0.0.1:' + port);
    await loaded();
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
    await page.locator('.metrics > div').filter({ hasText: 'Goods sales' }).getByText('$220,000.00', { exact: true }).waitFor();
    await page.locator('.metrics > div').filter({ hasText: 'Shipping charged' }).getByText('$28,500.00', { exact: true }).waitFor();
    assert.equal(await page.getByRole('columnheader', { name: 'Goods sales', exact: true }).count(), 1);
    assert.equal(await page.getByRole('columnheader', { name: 'Shipping charged', exact: true }).count(), 1);
    await page.screenshot({ path: path.join(output, 'desktop-profitability.png'), fullPage: true });
    await page.getByLabel('Include KTC transactions').uncheck(); await loaded();
    await page.getByLabel('Include NextTrade sales', { exact: true }).check(); await loaded();
    assert.equal(requests.at(-1).options.include_nexttrade, false);
    assert.equal(requests.at(-1).options.include_nexttrade_sales, true);
    await page.locator('.metrics').getByText('$1,500.00', { exact: true }).waitFor();
    await page.getByLabel('Include NextTrade expenses', { exact: true }).check(); await loaded();
    assert.equal(requests.at(-1).options.include_ktc, false);
    assert.equal(requests.at(-1).options.include_nexttrade_sales, true);
    await page.getByRole('tab', { name: 'Cash Movement', exact: true }).click(); await loaded();
    assert(await page.getByLabel('Include KTC transactions').isChecked());
    assert(!(await page.getByLabel('Include NextTrade expenses', { exact: true }).isChecked()));
    assert(!(await page.getByLabel('Include NextTrade receipts', { exact: true }).isDisabled()));
    await page.getByRole('tab', { name: 'Profitability', exact: true }).click(); await loaded();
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
    await page.getByRole('button', { name: 'Refresh report', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'Stale report.' }).waitFor();
    assert(await page.getByRole('heading', { name: 'Monthly comparison', exact: true }).isVisible());
    assert(!(await page.getByRole('button', { name: 'Export CSV', exact: true }).isDisabled()));
    await page.screenshot({ path: path.join(output, 'desktop-stale.png'), fullPage: true });
    mode = '401';
    await page.getByRole('button', { name: 'Refresh report', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'Session expired.' }).waitFor();
    assert.equal(await page.getByRole('heading', { name: 'Monthly comparison', exact: true }).count(), 0);
    assert(await page.getByRole('button', { name: 'Export CSV', exact: true }).isDisabled());
    await page.screenshot({ path: path.join(output, 'desktop-401.png'), fullPage: true });
    mode = 'success';
    await page.getByRole('button', { name: 'Refresh report', exact: true }).click(); await loaded();
    await page.getByLabel('Include KTC transactions').check(); await loaded();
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
    await page.getByRole('tab', { name: 'Cash Movement', exact: true }).click(); await loaded();
    const sourceDrill = page.getByRole('region', { name: 'Source drilldown', exact: true });
    assert.equal(await sourceDrill.locator('summary').filter({ hasText: /^RTM funding/ }).count(), 0);
    await sourceDrill.locator('summary').filter({ hasText: /^Supplier bills/ }).click();
    await sourceDrill.locator('details[open]').getByText('Category explanation; same bank movement').waitFor();
    assert.equal(await sourceDrill.locator('summary').filter({ hasText: /^Unallocated bank payment/ }).count(), 1);
    await page.getByRole('region', { name: 'Split payment explanations', exact: true }).locator('summary').filter({ hasText: /split-invalid/ }).click();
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
    await page.getByRole('tab', { name: 'Profitability', exact: true }).click(); await loaded();
    await page.getByLabel('Include NextTrade expenses', { exact: true }).uncheck(); await loaded();
    await page.locator('summary').filter({ hasText: /^Operating checking/ }).click();
    await checkLayout('Mobile profitability');
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: path.join(output, 'mobile-profitability.png'), fullPage: true });
    const countBeforeEvent = requests.length;
    const eventResponse = page.waitForResponse(response => response.url().endsWith('/api/accounting/profitability-cash-flow'));
    await page.evaluate(() => window.dispatchEvent(new Event('nt-ktc-expenses-changed'))); await eventResponse; await loaded();
    assert.equal(requests.length, countBeforeEvent + 1);
    await page.evaluate(() => window.setFixtureActive(false));
    await page.locator('section[aria-label="Profitability and Cash Flow"]').waitFor({ state: 'hidden' });
    const countInactive = requests.length;
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForTimeout(100);
    assert.equal(requests.length, countInactive);
    const resumeResponse = page.waitForResponse(response => response.url().endsWith('/api/accounting/profitability-cash-flow'));
    await page.evaluate(() => window.setFixtureActive(true)); await resumeResponse; await loaded();
    assert.equal(requests.length, countInactive + 1);
    const countBeforePoll = requests.length;
    const pollResponse = page.waitForResponse(response => response.url().endsWith('/api/accounting/profitability-cash-flow'));
    await page.clock.fastForward(60000); await pollResponse; await loaded();
    assert.equal(requests.length, countBeforePoll + 1);
    assert.deepEqual(errors, []);
    fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ passed: true, screenshots: fs.readdirSync(output).filter(name => name.endsWith('.png')), requests: requests.length, tests: ['AccountingTab bill target, labels, Back restoration and existing origin compatibility', 'desktop/mobile 1440/390/320 layout', 'no page overflow or overlapping totals', 'authenticated POST', 'per-view inclusion preferences', 'NextTrade sales independent of expense toggle', 'grouping does not refetch', 'CSV download and injection escaping', '503 stale preservation', '401 erases report and disables export', 'read-only BillPeek fallback and Escape', 'bill workflow callback receives exact target without modal', 'bill callback requires existing bill permissions', 'wire refunds', 'engine category rows substitute bank parents', 'valid/invalid split explanations', 'cash CSV explicitly separates explanation rows', 'expense-change event reload', 'inactive cleanup and resume', '60-second automatic poll', '300 internal coverage keys suppressed', 'no browser page errors'] }, null, 2));
    console.log('PASS: browser interaction suite. Screenshots and CSV: ' + output);
  } finally { if (browser) await browser.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });



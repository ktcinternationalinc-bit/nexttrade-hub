// Actual component + costing/projection/report helpers, synthetic evidence only.
// No application server, credentials, database, or external requests are used.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const repo = path.resolve(__dirname, '..'), req = createRequire(path.join(repo, 'package.json'));
const babel = req('next/dist/compiled/babel/core');
const entry = 'src/components/ProfitabilityOrderCosts.jsx';
const output = process.env.INBOUND_DRILLDOWN_UI_QA_OUTPUT || fs.mkdtempSync(path.join(os.tmpdir(), 'inbound-drilldown-ui-'));
const read = file => fs.readFileSync(path.join(repo, file), 'utf8');
const clone = value => JSON.parse(JSON.stringify(value));
const transform = file => babel.transformSync(read(file), { babelrc: false, configFile: false,
  presets: [req('next/dist/compiled/babel/preset-react')], plugins: [req('next/dist/compiled/babel/plugin-transform-modules-commonjs')] }).code;
function resolve(file, name) {
  assert(name.startsWith('.'), 'Unexpected external helper dependency ' + name);
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(file), name));
  const found = [base, base + '.js', base + '.jsx'].find(candidate => fs.existsSync(path.join(repo, candidate)));
  assert(found, 'Unresolved local dependency ' + name); return found;
}
const modules = new Map();
function helper(file) {
  if (modules.has(file)) return modules.get(file).exports;
  const module = { exports: {} }; modules.set(file, module);
  vm.runInThisContext('(function(module,exports,require){' + transform(file) + '\n})', { filename: file })(module, module.exports, name => helper(resolve(file, name)));
  return module.exports;
}

function fixtures({ validated = false, scale = 1, cnf = true, proofMissing = false } = {}) {
  const source = 'nextrade-live', status = validated ? 'validated' : 'unreviewed';
  const received = (id, sold) => ({ source, id, state: 'present', read_complete: true, is_draf: 0,
    original_reference: id === '7' ? '80222970' : '80222971', warehouse: { name: 'Houston USA' },
    logs: [{ id: id + '1', weight: sold, out_count: 1, out_order_id: '101', out_release_number: '1002-1159',
      out_status: 'shipped', out_shipped_date: '2026-06-24', out_in_house: 0, out_draft: 0, is_scan_out: 1 },
    { id: id + '2', weight: 10000 - sold, out_count: 0, is_scan_out: 0 }] });
  const receipts = [received('7', 4000), received('8', 6000)];
  const allocations = [
    { id: 'a', source, receipt_id: '7', bill_id: 'bill-a', bill_line_id: 'line-a', component: 'inbound_trucking', currency: 'USD', amount_cents: 100000, coverage_kind: 'full_receipt', covered_weight_lb: 10000, bill_status: 'validated', approved: true },
    { id: 'b', source, receipt_id: '8', bill_id: 'bill-b', bill_line_id: 'line-b', component: 'inbound_trucking', currency: 'USD', amount_cents: 50000, coverage_kind: 'partial_weight', covered_weight_lb: 5000, bill_status: status, approved: true },
  ];
  const cells = [0, 1].map(index => ({ invoice_id: 'invoice-a', invoice: 'AMERICA QA 1748', line_id: 'product-' + index,
    invoice_status: 'sent', invoice_date: '2026-06-24', customer: 'MAA KIRPA (fixture)', currency: 'USD',
    release: '10021159', release_raw: '1002-1159', pounds: (index ? 3000 : 6000) * scale,
    description: index ? 'Folds fabric - second product' : 'Seconds fabric - first product', product: index ? 'Folds' : 'Seconds',
    goods_revenue: index ? 2000 : 4000, transport_revenue: index ? 50 : 100,
    product_net_revenue: (index ? 2000 : 4000) - (cnf ? index ? 400 : 800 : 0),
    base_cost: index ? 800 : 1200, commission: index ? 50 : 100, inbound_allowance: index ? 60 : 120,
    brokerage: 0, bonded: 100, bonded_from: 'standard allowance', trucking_cost: index ? 300 : 600,
    freight_cost: index ? 100 : 200, trucking_kind: 'manual', freight_kind: 'manual', cost_method: 'manual',
    cnf_shipping_included: cnf, cnf_shipping_cost: cnf ? index ? 400 : 800 : 0,
    goods_profit: 1, transport_profit: cnf ? index ? 50 : 100 : index ? -350 : -700, profit: 1, complete: false, flags: [] }));
  const { buildProfitabilityInboundCosts } = helper('src/lib/profitability-inbound-costs.js');
  const calculated = buildProfitabilityInboundCosts({ receipts, allocations });
  const bills = [
    { id: 'bill-a', bill_number: 'F-14488', bill_date: '2026-05-28', vendor_name: 'NexPac fixture', validation_status: 'validated', amount: 1000 },
    { id: 'bill-b', bill_number: 'F-14501', bill_date: '2026-06-02', vendor_name: 'Carrier fixture', validation_status: status, amount: 500 },
  ];
  const proof = { source, order_id: '101', usable_for_costing: true, read_id: 4,
    generated_at: '2026-12-03T14:00:00Z', checked_at: '2026-12-03T14:00:01Z', order: { section: 'main',
      release_number: '1002-1159', status: 'shipped', shipped_date: '2026-06-24', links: [{ receipt_id: '7', scan_in_id: '71' }, { receipt_id: '8', scan_in_id: '81' }] } };
  const { projectInboundOrderCosts } = helper('src/lib/profitability-inbound-project.js');
  const projected = projectInboundOrderCosts({ cells, source, calculated, bills, proofs: proofMissing ? [] : [proof],
    warehouseRows: [{ source, section: 'main', order_id: 101, release_number: '1002-1159', status: 'shipped', conflict: false, shipped_date: '2026-06-24' }] });
  const { buildProfitabilityCashFlow } = helper('src/lib/profitability-cash-flow.js');
  const report = buildProfitabilityCashFlow({ profitability: { ok: true, cells: projected.cells, cost_review_available: true }, periods: [] },
    { from: '2026-06-01', to: '2026-06-30', includeKtc: false });
  return { rows: report.profitability.rows, projected, bills };
}

function bundle() {
  const definitions = new Map(), css = [];
  function visit(file) {
    if (definitions.has(file)) return;
    definitions.set(file, '');
    if (file.endsWith('.module.css')) {
      const body = read(file); css.push(body);
      definitions.set(file, 'module.exports=' + JSON.stringify(Object.fromEntries([...body.matchAll(/\.([a-zA-Z][\w-]*)/g)].map(match => [match[1], match[1]])))); return;
    }
    const code = transform(file), dependencies = {};
    for (const match of code.matchAll(/require\(["']([^"']+)["']\)/g)) {
      if (!match[1].startsWith('.')) { assert(['react', 'lucide-react'].includes(match[1])); continue; }
      dependencies[match[1]] = resolve(file, match[1]); visit(dependencies[match[1]]);
    }
    definitions.set(file, 'const require=name=>load((' + JSON.stringify(dependencies) + ')[name]||name);\n' + code);
  }
  visit(entry);
  return { css: css.join('\n'), script: 'const definitions={' + [...definitions].map(([name, code]) => JSON.stringify(name) + ':function(module,exports){' + code + '\n}').join(',') + '};\n'
    + `const cache={};function load(name){if(name==='react')return React;if(name==='lucide-react')return LucideReact;
      if(cache[name])return cache[name].exports;if(!definitions[name])throw Error('Unknown module '+name);
      const module={exports:{}};cache[name]=module;definitions[name](module,module.exports);return module.exports;}
      window.opened=[];window.fixtureReady=false;
      function App(){const [config,setConfig]=React.useState({rows:[],canBill:true,canInvoice:true,mode:'costs',key:0});
        window.showFixture=next=>{window.opened=[];setConfig(previous=>({...next,key:previous.key+1}));};window.fixtureReady=true;
        const view=load(${JSON.stringify(entry)}),Component=config.mode==='unreviewed'?view.UnreviewedBillCosts:view.default;
        return React.createElement('div',{className:'root'},React.createElement(Component,{...config,
          format:(value,currency='USD')=>typeof value==='number'&&Number.isFinite(value)?new Intl.NumberFormat('en-US',{style:'currency',currency}).format(value/100):'Not available',
          onOpen:row=>window.opened.push(row)}));}
      ReactDOM.createRoot(document.getElementById('app')).render(React.createElement(App));` };
}

async function main() {
  fs.mkdirSync(output, { recursive: true }); console.log('Artifacts: ' + output);
  const base = fixtures(), validated = fixtures({ validated: true }), scaled = fixtures({ scale: 2 }), nonCnf = fixtures({ cnf: false });
  const results = [], failures = [], external = [], requests = [], errors = [];
  const { orderCostGroups } = helper('src/lib/profitability-order-costs.js');
  const groups = orderCostGroups(base.rows), inbound = base.rows.filter(row => row.category === 'inbound_allowance');
  assert.equal(groups[0].goodsCents, 600000); assert.equal(groups[0].costCents, 431000); assert.equal(groups[0].profitCents, 184000);
  assert.equal(groups[0].grossProductCents, 280000); assert.equal(groups[0].shipmentExpenseCents, 111000); assert.equal(groups[0].transportProfitCents, 15000);
  assert.deepEqual(inbound.map(row => row.cents), [50667, 25333]);
  const packed = bundle(), tree = req('postcss').parse(read('src/app/globals.css'));
  tree.walkAtRules('import', rule => rule.remove());
  const globalCss = (await req('postcss')([req('tailwindcss')({ content: [{ raw: read(entry), extension: 'jsx' }], theme: { extend: {} }, plugins: [] })]).process(tree, { from: undefined })).css;
  const assets = {
    '/react.js': fs.readFileSync(path.join(path.dirname(req.resolve('react/package.json')), 'umd/react.development.js')),
    '/react-dom.js': fs.readFileSync(path.join(path.dirname(req.resolve('react-dom/package.json')), 'umd/react-dom.development.js')),
    '/lucide.js': fs.readFileSync(path.join(path.dirname(req.resolve('lucide-react/package.json')), 'dist/umd/lucide-react.js')),
    '/app.js': packed.script, '/style.css': globalCss + '\n' + packed.css + '\nbody{margin:0;font-family:Arial,sans-serif}',
  };
  const server = http.createServer((request, response) => {
    if (assets[request.url]) { response.setHeader('Content-Type', request.url.endsWith('.css') ? 'text/css' : 'text/javascript'); return response.end(assets[request.url]); }
    if (request.url === '/') { response.setHeader('Content-Type', 'text/html; charset=utf-8'); return response.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><main id="app"></main><script src="/react.js"></script><script>window.react=React;</script><script src="/react-dom.js"></script><script src="/lucide.js"></script><script src="/app.js"></script></body></html>'); }
    response.statusCode = 404; response.end();
  });
  let browser;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + server.address().port;
    const playwright = process.env.PLAYWRIGHT_MODULE_PATH ? require(process.env.PLAYWRIGHT_MODULE_PATH) : req('playwright');
    const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
    browser = await playwright.chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || (fs.existsSync(edge) ? edge : undefined) });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) { external.push(url.href); return route.abort('blockedbyclient'); }
      if (url.pathname !== '/' && !Object.hasOwn(assets, url.pathname)) { requests.push({ url: url.href, method: route.request().method() }); return route.abort('blockedbyclient'); }
      return route.continue();
    });
    const page = await context.newPage(); page.setDefaultTimeout(5000);
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.goto(origin); await page.waitForFunction(() => window.fixtureReady);
    const reset = async (rows = base.rows, props = {}) => {
      await page.evaluate(config => window.showFixture(config), { rows, canBill: true, canInvoice: true, mode: 'costs', ...props });
      await page.getByLabel(props.mode === 'unreviewed' ? 'Costs awaiting bill review' : 'Order cost breakdown', { exact: true }).waitFor();
    };
    const metric = label => page.getByRole('button', { name: 'AMERICA QA 1748 ' + label + ' breakdown', exact: true });
    const summary = (scope, name) => scope.locator('summary').filter({ hasText: name });
    const detail = label => page.getByRole('region', { name: 'AMERICA QA 1748 ' + label + ' calculation', exact: true });
    const openCost = async () => {
      await summary(page, 'AMERICA QA 1748 / Cost breakdown and supporting bills').click();
      await summary(page, /^Inbound allowance/).click();
      await page.getByRole('region', { name: 'Inbound receipt cost allocations' }).first().waitFor();
      return page.locator('.costEvidence');
    };
    const assertText = async (locator, expected) => assert((await locator.innerText()).includes(expected), 'Missing text: ' + expected);
    async function test(name, fn) {
      try { await fn(); results.push(name); console.log('PASS ' + name); }
      catch (error) { failures.push({ name, error: error.stack }); console.error('FAIL ' + name + ': ' + error.message); await page.screenshot({ path: path.join(output, 'failure-' + failures.length + '.png'), fullPage: true }); }
    }
    await test('actual engine/projection/report rows reconcile mixed receipts and stock without duplicate costs', async () => {
      await reset();
      assert.equal(await metric('Gross product P&L').innerText(), '$2,800.00');
      assert.equal(await metric('Shipment expenses').innerText(), '$1,110.00');
      assert.equal(await metric('Transport P&L').innerText(), '$150.00');
      assert.equal(await metric('Net shipment P&L').innerText(), '$1,840.00');
      assert.equal(base.projected.stock_sources.reduce((sum, row) => sum + row.remaining_cents, 0), 80000);
      await assertText(page.locator('.shipment .header'), 'MAA KIRPA (fixture)');
    });
    await test('each headline opens its correct arithmetic; CNF transport is deducted once', async () => {
      await reset();
      for (const [label, numbers] of [['Gross product P&L', ['$6,000.00', '$2,000.00', '$1,200.00', '$2,800.00']],
        ['Shipment expenses', ['$150.00', '$760.00', '$200.00', '$1,110.00']],
        ['Transport P&L', ['$150.00', '$0.00', '$1,200.00']], ['Net shipment P&L', ['$6,000.00', '$150.00', '$4,310.00', '$1,840.00']]]) {
        await metric(label).click(); for (const amount of numbers) await assertText(detail(label), amount);
        if (label === 'Transport P&L') await assertText(detail(label), 'It is not deducted here again.');
        await page.getByRole('button', { name: 'Close AMERICA QA 1748 calculation' }).click();
        assert.equal(await metric(label).getAttribute('aria-expanded'), 'false');
      }
    });
    await test('inbound cost has validated + unreviewed + remaining estimate, with cent-exact line totals', async () => {
      await reset(); const evidence = await openCost(); assert.equal(await evidence.count(), 2);
      await assertText(evidence.nth(0), 'Validated bills: $266.67 + unreviewed bills: $200.00 + estimated remainder: $40.00 = $506.67');
      await assertText(evidence.nth(1), 'Validated bills: $133.33 + unreviewed bills: $100.00 + estimated remainder: $20.00 = $253.33');
      await assertText(evidence.first(), 'Validated bill + Unreviewed bill + Estimated remainder');
      await assertText(page.locator('.orderSummary'), 'Total order costs'); await assertText(page.locator('.orderSummary'), '$4,310.00');
    });
    await test('original scan-in cost basis and invoice presentation weights remain distinct', async () => {
      await reset(); const evidence = await openCost();
      await assertText(evidence.first(), 'Order receipt weight: 10,000 lb from the original warehouse scan-in');
      await assertText(evidence.first(), '6,000 / 9,000 lb of the fixed order cost');
      await assertText(evidence.nth(1), '3,000 / 9,000 lb of the fixed order cost');
      await assertText(evidence.first(), 'Invoice weight only divides that order total');
      await assertText(evidence.first(), '2026-12-03T14:00:00Z');
      await assertText(evidence.first(), 'Unreviewed bills are provisional costs, not permission to pay a wire.');
    });
    await test('comparison is a reconstructed estimate, not a claimed frozen original; bills replace it', async () => {
      await reset(); const evidence = await openCost();
      await assertText(evidence.first(), 'Estimate under current rules (not a frozen original): $120.00 / Change: $386.67');
      await assertText(evidence.nth(1), 'Estimate under current rules (not a frozen original): $60.00 / Change: $193.33');
      assert.equal(inbound.reduce((sum, row) => sum + row.cents, 0), 76000);
    });
    await test('changing invoice presentation pounds cannot change cost/profit totals', async () => {
      await reset(scaled.rows); const evidence = await openCost();
      await assertText(evidence.first(), '12,000 / 18,000 lb'); await assertText(evidence.first(), '10,000 lb from the original');
      assert.equal(await metric('Net shipment P&L').innerText(), '$1,840.00');
      assert.deepEqual(scaled.rows.filter(row => row.category === 'inbound_allowance').map(row => row.cents), [50667, 25333]);
    });
    await test('bill validation changes evidence status, never adds another cost', async () => {
      await reset(validated.rows); const evidence = await openCost();
      await assertText(evidence.first(), 'Validated bills: $466.67 + unreviewed bills: $0.00 + estimated remainder: $40.00 = $506.67');
      assert.equal(await metric('Net shipment P&L').innerText(), '$1,840.00');
      assert(!await evidence.first().locator('.notice').innerText().then(text => text.includes('Unreviewed bill')));
    });
    await test('non-CNF shipping revenue is reduced by its actual transport cost, not all profit', async () => {
      await reset(nonCnf.rows); assert.equal(await metric('Transport P&L').innerText(), '-$1,050.00');
      assert.equal(await metric('Gross product P&L').innerText(), '$4,000.00');
      assert.equal(await metric('Net shipment P&L').innerText(), '$1,840.00');
      await metric('Transport P&L').click(); await assertText(detail('Transport P&L'), '$1,200.00');
    });
    await test('every receipt and supporting bill link opens exactly its bill, not its invoice', async () => {
      await reset(); await openCost();
      for (const regionName of ['Inbound receipt cost allocations', 'Supporting cost bills']) {
        const regions = page.getByRole('region', { name: regionName, exact: true });
        for (let row = 0; row < await regions.count(); row++) for (const [number, id, vendor, date] of [
          ['F-14488', 'bill-a', 'NexPac fixture', '2026-05-28'], ['F-14501', 'bill-b', 'Carrier fixture', '2026-06-02']]) {
          await regions.nth(row).getByRole('button', { name: regionName === 'Supporting cost bills' ? 'Bill ' + number : number, exact: true }).click();
          const opened = await page.evaluate(() => window.opened.at(-1));
          assert.equal(opened.bill_id, id); assert.equal(opened.invoice_id, null); assert.equal(opened.ref, number); assert.equal(opened.who, vendor); assert.equal(opened.date, date);
        }
      }
      assert.equal(await page.evaluate(() => window.opened.length), 8);
      assert.equal(await metric('Net shipment P&L').innerText(), '$1,840.00');
    });
    await test('customer invoice link retains invoice identity; calculations and keyboard toggles never request', async () => {
      await reset(); await page.getByRole('button', { name: 'Invoice AMERICA QA 1748', exact: true }).click();
      assert.equal(await page.evaluate(() => window.opened[0].invoice_id), 'invoice-a');
      await metric('Shipment expenses').focus(); await page.keyboard.press('Enter');
      await summary(detail('Shipment expenses'), /^Inbound allowance/).first().focus(); await page.keyboard.press('Enter');
      await detail('Shipment expenses').getByRole('region', { name: 'Inbound receipt cost allocations' }).waitFor();
      assert.equal(requests.length, 0); assert.equal(external.length, 0);
    });
    await test('unreviewed review entry links to pending bill only and preserves invoice link', async () => {
      await reset(inbound.map(row => ({ ...row, contribution_cents: row.unreviewed_bill_cents })), { mode: 'unreviewed' });
      const review = page.getByLabel('Costs awaiting bill review', { exact: true });
      await assertText(review, 'Already included in total order costs, not an additional expense.');
      assert.equal(await review.getByRole('button', { name: 'Open bill to review F-14501', exact: true }).count(), 2);
      assert.equal(await review.getByRole('button', { name: /F-14488/ }).count(), 0);
      await review.getByRole('button', { name: 'Open bill to review F-14501', exact: true }).first().click();
      const row = await page.evaluate(() => window.opened[0]); assert.equal(row.bill_id, 'bill-b'); assert.equal(row.review_bill, true); assert.equal(row.invoice_id, null);
      await summary(review, 'Calculation and supporting evidence').first().click();
      await review.getByRole('region', { name: 'Inbound receipt cost allocations' }).waitFor();
    });
    await test('no bill or invoice permission exposes no actionable record links', async () => {
      await reset(base.rows, { canBill: false, canInvoice: false }); await openCost();
      assert.equal(await page.locator('button.sourceButton').count(), 0);
      await assertText(page.locator('.costEvidence').first(), 'F-14488');
      await reset(inbound, { mode: 'unreviewed', canBill: false, canInvoice: false });
      assert.equal(await page.locator('button.sourceButton').count(), 0);
      await assertText(page.getByLabel('Costs awaiting bill review', { exact: true }), 'Bill access is required');
    });
    await test('missing order proof retains estimate with no receipt-actual claim or bill link', async () => {
      const missing = fixtures({ proofMissing: true }); await reset(missing.rows);
      await summary(page, 'AMERICA QA 1748 / Cost breakdown and supporting bills').click();
      await summary(page, /^Inbound allowance/).click();
      assert.equal(await page.getByRole('region', { name: 'Inbound receipt cost allocations' }).count(), 0);
      await assertText(page.locator('.costEvidence').first(), '6,000 lb x $0.02/lb inbound allowance');
      await assertText(page.locator('.costEvidence').first(), 'No supporting bill detail supplied');
    });
    await test('missing required cost remains unavailable, never zero profit certainty', async () => {
      const missing = clone(base.rows), row = missing.find(item => item.category === 'base_cost'); row.cents = null; row.signed_cents = null; row.profit_component_known = false;
      await reset(missing); assert.equal(await metric('Net shipment P&L').innerText(), 'Not available');
      await metric('Net shipment P&L').click(); await assertText(detail('Net shipment P&L'), 'Missing amounts are not zero.');
    });
    await test('selected-order and excluded/restricted rows cannot add hidden orders to totals', async () => {
      const extra = base.rows.map(row => ({ ...clone(row), id: 'other-' + row.id, invoice_id: 'other-invoice', ref: 'OTHER QA', release: '1002-9999' }));
      await reset([...base.rows, ...extra], { selectedRows: [base.rows[0]], selectedLabel: 'Selected goods sales' });
      assert.equal(await page.getByRole('region', { name: /shipment profitability$/ }).count(), 1);
      await reset([...base.rows, ...extra.map(row => ({ ...row, included: false }))]);
      assert.equal(await page.getByRole('region', { name: /shipment profitability$/ }).count(), 1);
      await reset(base.rows.map(row => ({ ...row, status: 'restricted' })));
      await assertText(page.getByLabel('Order cost breakdown', { exact: true }), 'No included order records');
    });
    for (const width of [1440, 390, 320]) await test('actual CSS, readable breakdown and scrollable bill links at ' + width + 'px', async () => {
      await page.setViewportSize({ width, height: 1000 }); await reset(); await openCost();
      await page.screenshot({ path: path.join(output, 'receipt-drilldown-' + width + '.png'), fullPage: true });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'Page overflows viewport');
      const bounds = await page.locator('.shipmentMetrics').evaluate(node => {
        const cells = [...node.children].map(element => element.getBoundingClientRect());
        return cells.every((a, i) => cells.every((b, j) => i === j || a.right <= b.left + 1 || b.right <= a.left + 1 || a.bottom <= b.top + 1 || b.bottom <= a.top + 1));
      }); assert(bounds, 'Metric labels overlap');
      const region = page.getByRole('region', { name: 'Inbound receipt cost allocations', exact: true }).first();
      await region.focus(); assert(await region.evaluate(node => document.activeElement === node));
      if (width < 600) { assert(await region.evaluate(node => node.scrollWidth > node.clientWidth)); await region.evaluate(node => { node.scrollLeft = node.scrollWidth; }); }
      await assertText(region, '$266.67'); await region.getByRole('button', { name: 'F-14488', exact: true }).click();
      assert.equal(await page.evaluate(() => window.opened.at(-1).bill_id), 'bill-a');
    });
    await test('allocated receipt bill share is not mislabeled as full source bill amount', async () => {
      await page.setViewportSize({ width: 1440, height: 1000 }); await reset(); await openCost();
      const table = page.getByRole('region', { name: 'Supporting cost bills', exact: true }).first();
      await assertText(table, '$266.67'); assert.equal(base.bills[0].amount, 1000);
      assert.equal(await table.getByRole('columnheader', { name: 'Allocated to this product line', exact: true }).count(), 1);
      assert.equal(await table.getByRole('columnheader', { name: 'Source bill amount', exact: true }).count(), 0,
        'This line\'s $266.67 share of a $1,000 bill is headed Source bill amount; label it allocated share or supply the full bill total separately.');
    });
    await test('no external requests, automatic API requests or browser errors across all flows', async () => {
      await page.waitForTimeout(100); assert.deepEqual(external, []); assert.deepEqual(requests, []); assert.deepEqual(errors, []);
    });
    fs.writeFileSync(path.join(output, 'fixture-audit.json'), JSON.stringify({ bills: base.bills, rows: inbound,
      expected: { goods_cents: 600000, shipping_cents: 15000, cost_cents: 431000, profit_cents: 184000, inbound_cents: 76000, stock_bill_cents: 80000 } }, null, 2));
    fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ passed: results.length, failed: failures.length, results, failures, external, requests, errors,
      limitation: 'Local actual React and pure-helper fixture coverage; onOpen callback verified, not live bill screen or API.' }, null, 2));
    console.log(`${results.length}/${results.length + failures.length} PASS`); if (failures.length) process.exitCode = 1;
  } finally { if (browser) await browser.close(); await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

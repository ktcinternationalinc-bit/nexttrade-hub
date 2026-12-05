// Actual report component + engine + hubFetch + component/compiled global CSS.
// Synthetic localhost only. Mapping/peek destinations are out-of-scope stubs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { createRequire } = require('node:module');
const { transform } = require('sucrase');
const { build, source, opts } = require('./test-profitability-1003-exclusion.cjs');
const root = path.resolve(__dirname, '..'), req = createRequire(path.join(root, 'package.json'));
const output = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'profitability-1003-ui-'));
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const components = ['ProfitabilityCashFlowTab', 'ProfitabilityCategoryEditor', 'ProfitabilityExpenseSelection',
  'ProfitabilityOrderCosts', 'ProfitabilityNexttradeCosts', 'ProfitabilitySalesSelection'];
const libs = ['hub-fetch', 'expense-report-events', 'cat-picker-state', 'profitability-cash-drilldown',
  'profitability-report-selections', 'profitability-order-costs'];
const code = file => transform(read(file), { transforms: ['imports', 'jsx'] }).code;
const css = ['ProfitabilityCashFlowTab', 'ProfitabilitySalesSelection'].map(name => read(`src/components/${name}.module.css`)).join('\n');
const styleKeys = Object.fromEntries([...css.matchAll(/\.([A-Za-z][\w-]*)/g)].map(m => [m[1], m[1]]));
async function main() {
  const globalTree = req('postcss').parse(read('src/app/globals.css'));
  globalTree.walkAtRules('import', rule => rule.remove());
  const globalCss = (await req('postcss')([req('tailwindcss')({
    content: components.map(name => ({ raw: read(`src/components/${name}.jsx`), extension: 'jsx' })),
    theme: { extend: {} }, plugins: [],
  })]).process(globalTree, { from: undefined })).css;
  const bundle = `const modules={};function define(name,fn){const module={exports:{}};fn(require,module,module.exports);modules[name]=module.exports;}
    function require(name){if(name==='react')return React;if(name==='react-dom')return ReactDOM;if(name==='lucide-react')return LucideReact;
    if(name.endsWith('.module.css'))return ${JSON.stringify(styleKeys)};
    if(name==='./supabase')return {supabase:{auth:{getSession:async()=>({data:{session:{access_token:'synthetic-local-only'}}})}}};
    if(['./InvoicePeek','./BillPeek','./InboundCostMappingsPanel'].includes(name))return {__esModule:true,default:()=>null};
    if(modules[name])return modules[name];throw Error('Unexpected dependency '+name);}
    ${libs.map(name => `define('../lib/${name}',function(require,module,exports){${code(`src/lib/${name}.js`)}});`).join('\n')}
    ${components.slice(1).map(name => `define('./${name}',function(require,module,exports){${code(`src/components/${name}.jsx`)}});`).join('\n')}
    define('report',function(require,module,exports){${code('src/components/ProfitabilityCashFlowTab.jsx')}});
    ReactDOM.createRoot(document.getElementById('app')).render(React.createElement(modules.report.default,{userProfile:{id:'synthetic-user',role:'super_admin'},isSuperAdmin:true}));`;
  const assets = {
    '/react.js': fs.readFileSync(path.join(path.dirname(req.resolve('react/package.json')), 'umd/react.development.js')),
    '/react-dom.js': fs.readFileSync(path.join(path.dirname(req.resolve('react-dom/package.json')), 'umd/react-dom.development.js')),
    '/lucide.js': fs.readFileSync(path.join(path.dirname(req.resolve('lucide-react/package.json')), 'dist/umd/lucide-react.js')),
    '/app.js': bundle, '/style.css': globalCss + '\n' + css + '\nbody{margin:0}#app{padding:8px}',
  };
  const server = http.createServer((request, response) => {
    if (assets[request.url]) {
      response.setHeader('Content-Type', request.url.endsWith('.css') ? 'text/css' : 'text/javascript'); response.end(assets[request.url]);
    } else if (request.url === '/') response.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="app"></div><script src="/react.js"></script><script>window.react=React;</script><script src="/react-dom.js"></script><script src="/lucide.js"></script><script src="/app.js"></script></body></html>');
    else { response.statusCode = 404; response.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const playwright = process.env.PLAYWRIGHT_MODULE_PATH ? require(process.env.PLAYWRIGHT_MODULE_PATH) : req('playwright');
  let browser;
  const checks = [], errors = [], unexpected = [], requests = [];
  const check = async (name, fn) => { await fn(); checks.push(name); console.log('PASS ' + name); };
  try {
    browser = await playwright.chromium.launch({ headless: true,
      executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.setDefaultTimeout(15000);
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) { unexpected.push(url.href); return route.abort(); }
      if (url.pathname === '/api/accounting/profitability-cash-flow') {
        const body = route.request().postDataJSON(); requests.push(body);
        const report = build(source(), { ...opts, exclude1003: body.exclude_1003,
          includeKtc: body.include_ktc, includeNexttrade: body.include_nexttrade, includeNexttradeSales: body.include_nexttrade_sales });
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, report }) });
      }
      if (url.pathname.startsWith('/api/')) { unexpected.push(url.pathname); return route.abort(); }
      return route.continue();
    });
    await page.goto(origin);
    const toggle = page.getByRole('checkbox', { name: 'Exclude 1003 release orders' });
    const refresh = page.getByRole('button', { name: 'Refresh report', exact: true });
    await check('default off; mounting and changing filters make no report request', async () => {
      await toggle.waitFor(); assert.equal(await toggle.isChecked(), false);
      await page.getByLabel('From', { exact: true }).fill(opts.from);
      await page.getByLabel('To', { exact: true }).fill(opts.to);
      await page.waitForTimeout(150); assert.equal(requests.length, 0);
    });
    await check('manual refresh sends false and shows full sales', async () => {
      await refresh.click(); await page.getByRole('button', { name: 'Total sales breakdown', exact: true }).waitFor();
      assert.equal(requests.length, 1); assert.equal(requests[0].exclude_1003, false);
      assert.match(await page.getByRole('button', { name: 'Total sales breakdown', exact: true }).innerText(), /2,200\.00/);
    });
    await check('keyboard toggle is local; refresh sends true and excludes only target order', async () => {
      await toggle.focus(); await page.keyboard.press('Space'); await page.waitForTimeout(150);
      assert.equal(await toggle.isChecked(), true); assert.equal(requests.length, 1);
      await refresh.click(); await page.getByText('1003 releases excluded / attributed sales, costs and expenses only').waitFor();
      assert.equal(requests.length, 2); assert.equal(requests[1].exclude_1003, true);
      assert.match(await page.getByRole('button', { name: 'Total sales breakdown', exact: true }).innerText(), /1,100\.00/);
      assert.match(await page.getByRole('button', { name: 'Total order costs breakdown', exact: true }).innerText(), /520\.00/);
    });
    await check('breakdown and grouping clicks never refetch', async () => {
      await page.getByRole('button', { name: 'Goods sales breakdown', exact: true }).click();
      await page.getByRole('region', { name: 'Selected total breakdown' }).waitFor();
      await page.getByLabel('Group by', { exact: true }).selectOption('shipment');
      await page.waitForTimeout(150); assert.equal(requests.length, 2);
    });
    await check('on to off restores cached full report; explicit refresh remains false', async () => {
      await toggle.uncheck(); await page.waitForTimeout(150); assert.equal(requests.length, 2);
      await refresh.click(); await page.getByRole('button', { name: 'Total sales breakdown', exact: true }).waitFor();
      assert.equal(requests.length, 3); assert.equal(requests[2].exclude_1003, false);
      assert.match(await page.getByRole('button', { name: 'Total sales breakdown', exact: true }).innerText(), /2,200\.00/);
    });
    await check('cash view has separate options and no order-scope switch or automatic request', async () => {
      await page.getByRole('tab', { name: 'Cash Movement', exact: true }).click();
      assert.equal(await toggle.count(), 0); assert.equal(requests.length, 3);
      await page.getByRole('tab', { name: 'Profitability', exact: true }).click();
      await toggle.waitFor(); assert.equal(requests.length, 3);
    });
    for (const width of [1440, 390, 320]) await check(`${width}px real component CSS: switch bounds and screenshot`, async () => {
      await page.setViewportSize({ width, height: 1000 });
      await toggle.scrollIntoViewIfNeeded();
      const bounds = await toggle.locator('..').boundingBox();
      assert(bounds.x >= 0 && bounds.x + bounds.width <= width + 1);
      const documentWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      assert(documentWidth <= width + 1, 'page-wide overflow: ' + documentWidth);
      await page.screenshot({ path: path.join(output, `${width}.png`), fullPage: true });
    });
    await check('no runtime errors, financial writes, or external requests', async () => {
      assert.deepEqual(errors, []); assert.deepEqual(unexpected, []);
    });
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
    fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ checks, errors, unexpected, requests,
      cssScope: 'Actual component CSS + compiled globals/Tailwind; isolated report, not production shell', output }, null, 2));
    console.log('Artifacts: ' + output);
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

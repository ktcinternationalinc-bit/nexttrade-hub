// Real React/WirePackagesPanel browser regression; synthetic localhost responses only.
// Behavioral coverage only: real inline component styles plus minimal fixture CSS.
// Production Tailwind/global styles are NOT loaded. Screenshots are diagnostic;
// passing at a viewport width does not certify layout, bounds, or responsiveness.
// Run: node scripts/test-nt-bill-grouping-ui.cjs [--repo <checkout>] [--ref <commit>] [--smoke]
// Optional PLAYWRIGHT_MODULE_PATH, PLAYWRIGHT_EXECUTABLE_PATH, NT_GROUP_UI_OUTPUT.
// No source modification, database, real credentials, or production browser session.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { execFileSync } = require('node:child_process');
const arg = process.argv.indexOf('--repo');
const repo = path.resolve(arg < 0 ? path.join(__dirname, '..') : process.argv[arg + 1]);
const refArg = process.argv.indexOf('--ref');
const sourceRef = refArg < 0 ? null : process.argv[refArg + 1];
const req = createRequire(path.join(repo, 'package.json'));
const output = process.env.NT_GROUP_UI_OUTPUT || fs.mkdtempSync(path.join(os.tmpdir(), 'nt-bill-grouping-ui-'));
fs.mkdirSync(output, { recursive: true });
const babel = req('next/dist/compiled/babel/core');
const source = file => sourceRef
  ? execFileSync('git', ['show', sourceRef + ':' + file], { cwd: repo, encoding: 'utf8' })
  : fs.readFileSync(path.join(repo, file), 'utf8');
const compile = text => babel.transformSync(text, { babelrc: false, configFile: false,
  presets: [req('next/dist/compiled/babel/preset-react')],
  plugins: [req('next/dist/compiled/babel/plugin-transform-modules-commonjs')] }).code;
const entry = 'src/components/WirePackagesPanel.jsx';
const stubFiles = new Set(['src/lib/supabase.js', 'src/components/BillLinesPanel.jsx', 'src/components/WireInboxPanel.jsx']);
const modules = new Map();
function collect(file) {
  if (modules.has(file) || stubFiles.has(file)) return;
  const code = compile(source(file)); modules.set(file, { code, dependencies: {} });
  for (const match of code.matchAll(/require\(["']([^"']+)["']\)/g)) {
    const name = match[1];
    if (name === 'react') continue;
    assert(name.startsWith('.'), 'Unexpected external dependency: ' + name);
    const base = path.posix.normalize(path.posix.join(path.posix.dirname(file), name));
    const resolved = [base, base + '.js', base + '.jsx'].find(candidate => fs.existsSync(path.join(repo, candidate)) && fs.statSync(path.join(repo, candidate)).isFile());
    assert(resolved, 'Unresolved module ' + name + ' in ' + file);
    modules.get(file).dependencies[name] = resolved; collect(resolved);
  }
}
collect(entry);
const bundle = `const factories={},cache={};
function load(id){if(cache[id])return cache[id];
if(id==='react')return React;
if(id==='src/lib/supabase.js')return {supabase:{auth:{getSession:async()=>({data:{session:{access_token:'synthetic-fixture-only'}}})}}};
if(id==='src/components/BillLinesPanel.jsx')return {__esModule:true,default:()=>null,PriceCheckBox:()=>null};
if(id==='src/components/WireInboxPanel.jsx')return {__esModule:true,default:()=>null};
const item=factories[id];if(!item)throw Error('Unmapped fixture module '+id);
const exports={};cache[id]=exports;item.run(name=>load(item.deps[name]||name),exports);return exports;}
${[...modules].map(([id, value]) => `factories[${JSON.stringify(id)}]={deps:${JSON.stringify(value.dependencies)},run:function(require,exports){${value.code}\n}};`).join('\n')}
function App(){const[preset,setPreset]=React.useState(null);window.fixturePreset=setPreset;
return React.createElement(load(${JSON.stringify(entry)}).default,{userProfile:{id:'synthetic-user',role:'super_admin'},
perms:{prepare:true,bills:false,superAdmin:true},preset,
toast:{success:text=>window.fixtureToasts.push(text),error:text=>window.fixtureToasts.push(text)}});}
window.fixtureToasts=[];ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(App));`;
const react = fs.readFileSync(path.join(path.dirname(req.resolve('react/package.json')), 'umd/react.development.js'));
const reactDom = fs.readFileSync(path.join(path.dirname(req.resolve('react-dom/package.json')), 'umd/react-dom.development.js'));
const html = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:16px;font:14px Arial;color:#111;background:#fff}button,input,select{font:inherit}table{border-collapse:collapse;width:100%}button{cursor:pointer}button:disabled{cursor:not-allowed}</style></head><body><div id="root"></div><script src="/react.js"></script><script src="/react-dom.js"></script><script src="/fixture.js"></script></body></html>';
const results = [], requests = [], held = [], failures = [], pageErrors = [], forbidden = [];
const parties = [{ kind: 'affiliate', name: 'NextTrade Industries' }];
function bill(id, open, extra = {}) {
  return { id, open, total_amount: open, vendor_name: 'Synthetic Vendor A', bill_number: id,
    record_status: 'active', validation_status: 'validated', nextrade_bill: true,
    release_optional: true, currency: 'USD', ...extra };
}
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(test, message, limit = 3500) {
  const end = Date.now() + limit;
  while (!test()) {
    if (pageErrors.length) throw Error(pageErrors.join('\n'));
    if (Date.now() >= end) throw Error(message); await delay(30);
  }
}
async function check(name, test) {
  try { await test(); results.push({ name, pass: true }); console.log('PASS ' + name); }
  catch (error) { const text = error.stack || String(error); results.push({ name, pass: false, error: text }); failures.push(name); console.error('FAIL ' + name + ': ' + text); }
}
let browser, context, page, server;
(async () => {
  const bundled = 'C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1123-915-0_26.1123.915.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright';
  const playwright = process.env.PLAYWRIGHT_MODULE_PATH ? require(process.env.PLAYWRIGHT_MODULE_PATH) : fs.existsSync(bundled) ? require(bundled) : req('playwright');
  server = http.createServer((request, response) => {
    const asset = request.url === '/react.js' ? react : request.url === '/react-dom.js' ? reactDom : request.url === '/fixture.js' ? bundle : html;
    response.setHeader('content-type', request.url.endsWith('.js') ? 'text/javascript' : 'text/html'); response.end(asset);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  browser = await playwright.chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' });
  context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) { forbidden.push(request.url()); await route.abort(); return; }
    if (!url.pathname.startsWith('/api/')) { await route.continue(); return; }
    const body = request.postDataJSON(); requests.push(body);
    if (body.action === 'open_bills') { held.push({ body, route, done: false }); return; }
    let data;
    switch (body.action) {
      case 'list': data = { ok: true, packages: [] }; break;
      case 'setup': data = { ok: true, parties, signers: [{ id: 'a' }, { id: 'b' }], unknown_paid_via: {} }; break;
      case 'payees': data = { ok: true, parties, vendors: ['Synthetic Vendor A'] }; break;
      case 'funding_lines': data = { ok: true, lines: [] }; break;
      default: forbidden.push(body.action); data = { ok: false, error: 'Fixture forbids action ' + body.action };
    }
    await route.fulfill({ json: data });
  });
  async function fresh(width = 1440) {
    if (page) await page.close(); held.length = 0; requests.length = 0; pageErrors.length = 0;
    page = await context.newPage(); await page.setViewportSize({ width, height: 1000 });
    page.on('pageerror', error => pageErrors.push(error.message));
    page.setDefaultTimeout(3500); page.setDefaultNavigationTimeout(30000);
    await page.goto(origin, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof window.fixturePreset === 'function');
    await page.getByRole('button', { name: /New wire/ }).first().waitFor();
  }
  async function preset(ids, n, label = 'Synthetic group') {
    await page.evaluate(value => window.fixturePreset(value), { bill_ids: ids, n, payee: 'NextTrade Industries', group_label: label });
  }
  async function reply(index, bills) {
    const item = held[index]; assert(item && !item.done, 'Missing outstanding response ' + index);
    item.done = true; await item.route.fulfill({ json: { ok: true, bills } });
    await delay(70); await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  }
  function row(id) { return page.locator('tr').filter({ hasText: 'Bill ' + id }).filter({ has: page.locator('input[aria-label]') }); }
  function amount(id) { return row(id).locator('td').last().locator('input'); }
  async function value(id, expected) { await amount(id).waitFor(); assert.equal(await amount(id).inputValue(), expected); }

  await check('actual new-wire opening loads bill list without a component ReferenceError', async () => {
    await fresh(); await page.getByRole('button', { name: /New wire/ }).first().click();
    await page.getByRole('button', { name: /NextTrade Industries.*pays the vendors/ }).click();
    await waitFor(() => held.length === 1, 'Opening did not request open_bills');
    await reply(0, [bill('OPEN-80', 80)]); await row('OPEN-80').waitFor();
    assert.deepEqual(pageErrors, []); await page.screenshot({ path: path.join(output, '01-opening-1440.png'), fullPage: true });
  });
  if (failures.length || process.argv.includes('--smoke')) return;

  await check('group preset selects validated rows only and preserves manually typed partial/comma amounts on group tick', async () => {
    await fresh(); await preset(['AMOUNT-80', 'SECOND-20', 'PENDING-30'], 1);
    await waitFor(() => held.length === 1, 'Preset did not request bills');
    await reply(0, [bill('AMOUNT-80', 80), bill('SECOND-20', 20, { vendor_name: 'Synthetic Vendor B' }), bill('PENDING-30', 30, { validation_status: 'pending' }), bill('UNRELATED-90', 90)]);
    await value('AMOUNT-80', '80');
    const pending = row('PENDING-30').getByRole('checkbox');
    assert.equal(await pending.isDisabled(), true); assert.equal(await pending.isChecked(), false);
    assert.equal(await row('PENDING-30').locator('td').last().locator('input').count(), 0);
    await row('PENDING-30').click(); assert.equal(await pending.isChecked(), false);
    assert.equal(await row('UNRELATED-90').count(), 0);
    await row('SECOND-20').getByRole('checkbox').uncheck();
    await amount('AMOUNT-80').fill('5');
    await page.getByRole('button', { name: 'Include all payable bills' }).click();
    await value('AMOUNT-80', '5'); await value('SECOND-20', '20');
    assert.match(await page.locator('body').innerText(), /Total to wire: \$25\.00/);
    await amount('AMOUNT-80').fill('1,000.00');
    assert.match(await page.locator('body').innerText(), /Total to wire: \$1,020\.00/);
    await page.screenshot({ path: path.join(output, '02-selected-amounts.png'), fullPage: true });
  });
  await check('clearing and selecting the scoped group again leaves unrelated and unvalidated bills out', async () => {
    const before = requests.length;
    await page.getByRole('button', { name: 'Clear selection' }).click();
    assert.equal(await amount('SECOND-20').count(), 0);
    await page.getByRole('button', { name: 'Include all payable bills' }).click();
    await value('SECOND-20', '20'); await value('AMOUNT-80', '80');
    assert.equal(await row('PENDING-30').getByRole('checkbox').isChecked(), false);
    assert.equal(await row('UNRELATED-90').count(), 0);
    assert.equal(requests.length, before);
  });
  await check('older same-payee response cannot fill a newer preset while its request is pending', async () => {
    await fresh(); await preset(['OLD-40'], 1, 'Old group'); await waitFor(() => held.length === 1, 'First request missing');
    await preset(['NEW-80'], 2, 'New group'); await waitFor(() => held.length === 2, 'Second request missing');
    await reply(0, [bill('NEW-80', 40), bill('OLD-40', 40)]);
    assert.equal(await row('NEW-80').count(), 0); assert.equal(await row('OLD-40').count(), 0);
    await reply(1, [bill('NEW-80', 80)]); await value('NEW-80', '80');
    assert.match(await page.locator('body').innerText(), /New group/);
    assert.doesNotMatch(await page.locator('body').innerText(), /Old group/);
  });
  await check('older same-payee response arriving last cannot overwrite the new wire amount', async () => {
    await fresh(); await preset(['OLD-40'], 1); await waitFor(() => held.length === 1, 'First request missing');
    await page.getByRole('button', { name: /Close/ }).first().click();
    await preset(['NEW-80'], 2); await waitFor(() => held.length === 2, 'Reopened request missing');
    await reply(1, [bill('NEW-80', 80)]); await value('NEW-80', '80');
    await reply(0, [bill('NEW-80', 40)]); await value('NEW-80', '80');
    assert.match(await row('NEW-80').innerText(), /80\.00/);
  });
  await check('leaving the scoped editor and opening a vendor wire clears its preset and rejects the previous reply', async () => {
    await fresh(); await preset(['PAYEE-80'], 1, 'Previous affiliate group'); await waitFor(() => held.length === 1, 'First request missing');
    assert.equal(await page.getByRole('button', { name: /A vendor directly/ }).count(), 0);
    await page.getByRole('button', { name: /Close/ }).first().click();
    await page.getByRole('button', { name: /New wire/ }).first().click();
    await page.getByRole('button', { name: /A vendor directly/ }).click();
    await waitFor(() => held.length === 2, 'New payee request missing');
    assert.doesNotMatch(await page.locator('body').innerText(), /Opened from Nextrade bills/);
    await reply(1, [bill('PAYEE-80', 80)]);
    await row('PAYEE-80').waitFor(); assert.equal(await row('PAYEE-80').getByRole('checkbox').isChecked(), false);
    await reply(0, [bill('PAYEE-80', 40)]);
    assert.equal(await row('PAYEE-80').getByRole('checkbox').isChecked(), false);
    assert.doesNotMatch(await page.locator('body').innerText(), /Previous affiliate group|is ticked from/);
    assert.match(await row('PAYEE-80').innerText(), /80\.00/);
  });
  await check('actual BillsTab category toggle handles normal and prototype-named group keys', async () => {
    const text = source('src/components/BillsTab.jsx');
    const start = text.indexOf('function toggleNt(key) {'), end = text.indexOf('\n', start);
    assert(start >= 0); const scope = { openNt: {}, setOpenNt: result => { scope.openNt = result; } };
    vm.createContext(scope); vm.runInContext(text.slice(start, end), scope);
    for (const key of ['office_supplies', '__proto__', 'constructor']) {
      scope.key = key; vm.runInContext('toggleNt(key)', scope); assert.equal(scope.openNt[key], true);
      vm.runInContext('toggleNt(key)', scope); assert.equal(Object.prototype.hasOwnProperty.call(scope.openNt, key), false);
    }
  });
  await check('390px behavioral check: wire opens and unvalidated bill stays disabled (not responsive-layout QA)', async () => {
    await fresh(390); await preset(['MOBILE-80', 'MOBILE-PENDING'], 1);
    await waitFor(() => held.length === 1, 'Mobile preset missing');
    await reply(0, [bill('MOBILE-80', 80), bill('MOBILE-PENDING', 30, { validation_status: 'pending' })]);
    await value('MOBILE-80', '80'); assert.equal(await row('MOBILE-PENDING').getByRole('checkbox').isDisabled(), true);
    assert.deepEqual(pageErrors, []); await page.screenshot({ path: path.join(output, '03-mobile-390.png'), fullPage: true });
  });
  await check('fixture made no write request and no external network request', async () => { assert.deepEqual(forbidden, []); });
})().catch(error => { failures.push('harness'); console.error(error); results.push({ name: 'harness', pass: false, error: error.stack }); })
.finally(async () => {
  if (context) await context.close().catch(() => {});
  if (browser) await browser.close().catch(() => {});
  if (server) await new Promise(resolve => server.close(resolve));
  let commit = 'unknown'; try { commit = execFileSync('git', ['rev-parse', sourceRef || 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim(); } catch {}
  const report = { repo, commit, sourceRef: sourceRef || 'working-tree', tests: results, pageErrors, forbidden, passed: results.filter(r => r.pass).length, failed: failures.length,
    cssScope: 'Actual inline component styles plus minimal fixture CSS; no production Tailwind/global stylesheet',
    responsiveLayoutVerified: false,
    stubbedChildren: ['BillLinesPanel', 'WireInboxPanel'], actual: ['WirePackagesPanel', 'React', 'hubFetch', 'wire-bill-tree', 'wire-audit'], sourceEdits: false };
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ passed: report.passed, failed: report.failed, artifacts: output }));
  if (failures.length) process.exitCode = 1;
});

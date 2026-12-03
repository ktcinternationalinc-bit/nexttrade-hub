// Actual panel + pure costing helpers + Hub CSS + hubFetch; only auth/API are fixtures.
// No dependency installs or non-local requests. All artifacts go to a temporary folder.
// Optional: PLAYWRIGHT_MODULE_PATH, PLAYWRIGHT_EXECUTABLE_PATH, INBOUND_UI_QA_OUTPUT.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const repo = path.resolve(__dirname, '..');
const req = createRequire(path.join(repo, 'package.json'));
const babel = req('next/dist/compiled/babel/core');
const output = process.env.INBOUND_UI_QA_OUTPUT || fs.mkdtempSync(path.join(os.tmpdir(), 'inbound-mapping-ui-'));
const panelPath = 'src/components/InboundCostMappingsPanel.jsx';
const source = 'nextrade-live';
const billId = '10000000-0000-4000-8000-000000000001';
const lineId = '20000000-0000-4000-8000-000000000001';
const secondLineId = '20000000-0000-4000-8000-000000000002';
const clone = value => JSON.parse(JSON.stringify(value));
const read = file => fs.readFileSync(path.join(repo, file), 'utf8');
function compile(file) {
  return babel.transformSync(read(file), { babelrc: false, configFile: false,
    presets: [req('next/dist/compiled/babel/preset-react')],
    plugins: [req('next/dist/compiled/babel/plugin-transform-modules-commonjs')] }).code;
}
function fixtures() {
  const bill = { id: billId, vendor_name: 'Fixture Carrier', bill_number: 'F-14488',
    bill_date: '2026-06-01', validation_status: 'pending', currency: 'USD', record_status: 'active', disputed: false };
  const line = { id: lineId, bill_id: billId, amount: 400, cost_amount: null, line_kind: 'charge',
    description: 'Inbound freight - four original scan-in pallets', bill, eligible: true,
    snapshot: { bill_id: billId, line_id: lineId, amount: 400, description: 'Inbound freight - four original scan-in pallets' },
    mapping: null };
  const receipt = { id: 'r1', source, state: 'present', read_complete: true, is_draf: 0,
    reference_number: '80222971', receipt_date: '2026-06-01', version_no: 7, content_hash: 'current-original-scan-in-basis',
    warehouse: { id: 'w1', name: 'Houston USA' }, log_count: 4,
    invoice_weight: 90000, tare: 220,
    logs: [
      { id: 'sold', weight: 100, is_scan_out: 1, out_count: 1, out_order_id: 'order1', out_release_number: '1002-1159',
        out_status: 'shipped', out_shipped_date: '2026-06-24', out_in_house: 0, out_draft: 0 },
      { id: 'stock', weight: 200, is_scan_out: 0, out_count: 0 },
      { id: 'internal', weight: 50, is_scan_out: 1, out_count: 1, out_order_id: 'house1', out_release_number: 'IH-10',
        out_status: 'shipped', out_shipped_date: '2026-06-20', out_in_house: 1, out_draft: 0 },
      { id: 'unclear', weight: 50, is_scan_out: 1, out_count: 2 },
    ] };
  const other = { ...clone(receipt), id: 'r2', reference_number: '80222972', version_no: 3, content_hash: 'receipt-two',
    logs: [{ id: 'other-stock', weight: 800, is_scan_out: 0, out_count: 0 }], log_count: 1 };
  const draft = { ...clone(other), id: 'r-draft', reference_number: 'DRAFT-LOAD', is_draf: 1 };
  const second = { ...clone(line), id: secondLineId, description: 'Second bill line for local selection', amount: 200,
    snapshot: { ...line.snapshot, line_id: secondLineId, amount: 200 } };
  return { ok: true, installed: true, source, can_manage: true, history_floor: null, payroll_excluded: false,
    from: '2026-06-01', to: '2026-06-30', lines: [line, second], receipts: [receipt, other, draft],
    receipt_population: 'stored_receipts_only', warehouse_read: false };
}

function bundle(entry) {
  const modules = new Map(), css = [];
  function visit(file) {
    if (modules.has(file)) return;
    modules.set(file, '');
    if (file.endsWith('.module.css')) {
      const body = read(file), styles = Object.fromEntries([...body.matchAll(/\.([a-zA-Z][\w-]*)/g)].map(m => [m[1], m[1]]));
      css.push(body); modules.set(file, 'module.exports=' + JSON.stringify(styles)); return;
    }
    const compiled = compile(file), dependencies = {};
    for (const match of compiled.matchAll(/require\(["']([^"']+)["']\)/g)) {
      const name = match[1];
      if (!name.startsWith('.')) continue;
      const base = path.posix.normalize(path.posix.join(path.posix.dirname(file), name));
      if (base === 'src/lib/supabase') { dependencies[name] = 'fixture-auth'; continue; }
      const resolved = [base, base + '.js', base + '.jsx'].find(candidate => fs.existsSync(path.join(repo, candidate)));
      assert(resolved, 'Missing local dependency ' + name + ' from ' + file);
      dependencies[name] = resolved; visit(resolved);
    }
    modules.set(file, 'const require=name=>load((' + JSON.stringify(dependencies) + ')[name]||name);\n' + compiled);
  }
  visit(entry);
  const script = 'const definitions={' + [...modules].map(([name, body]) => JSON.stringify(name) + ':function(module,exports){' + body + '\n}').join(',') + '};\n'
    + `const cache={};function load(name){if(name==='react')return React;if(name==='react-dom')return ReactDOM;if(name==='lucide-react')return LucideReact;
      if(name==='fixture-auth')return {supabase:{auth:{getSession:async()=>({data:{session:{access_token:'local-fixture-only'}}})}}};
      if(cache[name])return cache[name].exports;if(!definitions[name])throw Error('Missing module '+name);
      const module={exports:{}};cache[name]=module;definitions[name](module,module.exports);return module.exports;}
      window.fixtureChanges=[];window.fixtureBills=[];window.fixtureClosed=0;
      function App(){const [open,setOpen]=React.useState(true);const [canManage,setCanManage]=React.useState(true);const [active,setActive]=React.useState(true);
        window.setFixtureManage=setCanManage;window.openFixture=()=>setOpen(true);window.setFixtureActive=setActive;window.setFixtureOpen=setOpen;
        return open?React.createElement(load(${JSON.stringify(entry)}).default,{
          from:'2026-06-01',to:'2026-06-30',active,canManage,canEdit:canManage,userProfile:{id:'fixture-user',role:'super_admin'},modulePerms:{},
          onChanged:value=>window.fixtureChanges.push(value||true),onOpenBill:bill=>window.fixtureBills.push(bill),
          onClose:()=>{window.fixtureClosed++;setOpen(false);}}):React.createElement('button',{onClick:()=>setOpen(true)},'Reopen mappings');}
      ReactDOM.createRoot(document.getElementById('app')).render(React.createElement(App));`;
  return { script, css: css.join('\n') };
}

async function main() {
  fs.mkdirSync(output, { recursive: true });
  console.log('Fixture artifacts: ' + output);
  assert(fs.existsSync(path.join(repo, panelPath)), 'Panel is not ready: ' + panelPath);
  let playwright;
  try { playwright = process.env.PLAYWRIGHT_MODULE_PATH ? require(process.env.PLAYWRIGHT_MODULE_PATH) : req('playwright'); }
  catch { throw new Error('Set PLAYWRIGHT_MODULE_PATH to installed Playwright. This test never installs packages.'); }
  console.log('Compiling actual panel and local dependencies');
  const packed = bundle(panelPath);
  console.log('Compiling Hub styles');
  const tree = req('postcss').parse(read('src/app/globals.css'));
  tree.walkAtRules('import', rule => rule.remove());
  const globalCss = (await req('postcss')([req('tailwindcss')({ content: [{ raw: read(panelPath), extension: 'jsx' }], theme: { extend: {} }, plugins: [] })]).process(tree, { from: undefined })).css;
  console.log('Hub styles compiled');
  const assets = {
    '/react.js': fs.readFileSync(path.join(path.dirname(req.resolve('react/package.json')), 'umd/react.development.js')),
    '/react-dom.js': fs.readFileSync(path.join(path.dirname(req.resolve('react-dom/package.json')), 'umd/react-dom.development.js')),
    '/lucide.js': fs.readFileSync(path.join(path.dirname(req.resolve('lucide-react/package.json')), 'dist/umd/lucide-react.js')),
    '/app.js': packed.script, '/style.css': globalCss + '\n' + packed.css + '\nbody{margin:0;font-family:Arial,sans-serif}' };
  const server = http.createServer((request, response) => {
    if (assets[request.url]) { response.setHeader('Content-Type', request.url.endsWith('.css') ? 'text/css' : 'text/javascript'); return response.end(assets[request.url]); }
    if (request.url === '/') { response.setHeader('Content-Type', 'text/html; charset=utf-8'); return response.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><main id="app"></main><script src="/react.js"></script><script>window.react=React;</script><script src="/react-dom.js"></script><script src="/lucide.js"></script><script src="/app.js"></script></body></html>'); }
    response.statusCode = 404; response.end();
  });
  let browser;
  const results = [], failures = [], errors = [], requests = [], external = [];
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + server.address().port;
    console.log('Fixture server: ' + origin);
    const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
    const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH || (fs.existsSync(edge) ? edge : undefined);
    browser = await playwright.chromium.launch({ executablePath, headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.setDefaultTimeout(5000);
    page.on('pageerror', error => errors.push(error.message));
    let mode = 'success', data = fixtures(), releaseSave = null;
    await page.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== origin) { external.push(request.url()); return route.abort('blockedbyclient'); }
      if (!url.pathname.startsWith('/api/')) return route.continue();
      const body = request.postDataJSON(); requests.push({ path: url.pathname, body, authorization: request.headers().authorization });
      if (url.pathname !== '/api/accounting/inbound-cost-mappings') return route.fulfill({ status: 500, json: { ok: false, error: 'Unexpected API request' } });
      if (mode === 'denied') return route.fulfill({ status: 403, json: { ok: false, error: 'Profitability, bill and warehouse-check access are required.' } });
      if (mode === 'uninstalled') return route.fulfill({ status: 503, json: { ok: false, error: 'Receipt cost mapping is not installed.' } });
      if (body.action === 'save') {
        if (mode === 'conflict') return route.fulfill({ status: 409, json: { ok: false, error: 'Allocation was not saved (INBOUND_CONFLICT). Refresh and check the source amounts and covered pounds.' } });
        if (mode === 'uncertain') return route.fulfill({ status: 503, json: { ok: false, error: 'Save confirmation could not be verified. Refresh before retrying; the mapping may have been saved.' } });
        if (mode === 'malformed') return route.fulfill({ json: { ok: true, version: null, parts: body.parts } });
        if (mode === 'hold') await new Promise(resolve => { releaseSave = resolve; });
        return route.fulfill({ json: { ok: true, source, can_manage: true,
          version: { id: '30000000-0000-4000-8000-000000000001', revision: body.revision + 1, source, bill_id: billId, bill_line_id: body.bill_line_id }, parts: body.parts } });
      }
      return route.fulfill({ json: clone(data) });
    });
    async function test(name, fn) {
      try { await fn(); results.push(name); console.log('PASS ' + name); }
      catch (error) { failures.push({ name, error: error.stack }); console.error('FAIL ' + name + ': ' + error.message); await page.screenshot({ path: path.join(output, 'failure-' + failures.length + '.png'), fullPage: true }); }
    }
    const reset = async (nextMode = 'success', response = fixtures()) => { mode = nextMode; data = response; requests.length = 0; await page.goto(origin); await page.getByRole('button', { name: /refresh mappings/i }).waitFor(); };
    const refresh = async () => {
      const response = page.waitForResponse(r => r.url().endsWith('/api/accounting/inbound-cost-mappings'));
      await page.getByRole('button', { name: 'Refresh mappings', exact: true }).click(); await response;
      await page.getByRole('status').filter({ hasText: 'Mappings refreshed.' }).waitFor();
    };
    const lineButton = () => page.getByRole('button', { name: /F-14488.*Inbound freight - four original/i });
    const secondButton = () => page.getByRole('button', { name: /F-14488.*Second bill line/i });
    const receiptSelect = index => page.locator('label').filter({ hasText: new RegExp('^Receipt ' + index) }).locator('select');
    const saveButton = () => page.getByRole('button', { name: 'Save allocation', exact: true });
    const reasonInput = () => page.locator('label').filter({ hasText: /^Reason for this version/ }).locator('textarea');
    const makeDraft = async (amount = '400.00') => {
      await lineButton().click(); await page.getByRole('button', { name: 'Add receipt', exact: true }).click();
      await receiptSelect(1).selectOption('r1'); await page.getByLabel('Allocated USD 1', { exact: true }).fill(amount);
      await reasonInput().fill('Match original inbound load costs');
    };
    const loadDraft = async (nextMode = 'success', response = fixtures()) => { await reset('success', response); await refresh(); await makeDraft(); mode = nextMode; };
    const noFetch = async action => { const count = requests.length; await action(); await page.waitForTimeout(120); assert.equal(requests.length, count); };
    const dialog = async (accept, action) => {
      let handler, timer;
      const got = new Promise((resolve, reject) => {
        handler = async d => { assert.equal(d.type(), 'confirm'); accept ? await d.accept() : await d.dismiss(); resolve(d.message()); };
        page.once('dialog', handler); timer = setTimeout(() => reject(new Error('Expected dirty/retirement confirmation dialog')), 5500);
      });
      try { return await Promise.all([got, action()]); }
      finally { clearTimeout(timer); page.off('dialog', handler); }
    };
    const changes = () => page.evaluate(() => window.fixtureChanges.length);
    await reset();
    // Interaction cases are below; they intentionally exercise the real component.
    await test('panel renders with no automatic requests and heading receives keyboard focus', async () => {
      await page.waitForTimeout(250); assert.equal(requests.length, 0); assert.equal(errors.length, 0);
      assert(await page.getByRole('heading', { name: 'Inbound trucking allocations', exact: true }).evaluate(node => node === document.activeElement));
    });
    await page.screenshot({ path: path.join(output, 'initial-1440.png'), fullPage: true });
    await test('date changes are local; explicit Refresh sends one authenticated list request', async () => {
      await noFetch(async () => { await page.getByLabel('Bill date from').fill('2026-05-01'); await page.getByLabel('Bill date to').fill('2026-07-31'); });
      await refresh(); assert.equal(requests.length, 1);
      assert.deepEqual(requests[0].body, { action: 'list', from: '2026-05-01', to: '2026-07-31', user_id: 'fixture-user' });
      assert.equal(requests[0].authorization, 'Bearer local-fixture-only');
      assert.match(await page.locator('body').innerText(), /Stored receipts only; no fresh warehouse read/);
    });
    await test('search/status and switching bill lines never fetch', async () => {
      await noFetch(async () => {
        await page.getByLabel('Find a bill line').fill('Second'); assert.equal(await lineButton().count(), 0); await secondButton().waitFor();
        await page.getByLabel('Find a bill line').fill(''); await page.locator('label').filter({ hasText: /^Status/ }).locator('select').selectOption('current');
        await page.getByText('No bill lines match these filters.').waitFor();
        await page.locator('label').filter({ hasText: /^Status/ }).locator('select').selectOption('all');
        await secondButton().click(); await lineButton().click();
      });
    });
    await test('pending costs labelled Not payable with no wire/payment action', async () => {
      assert.match(await page.locator('body').innerText(), /Unvalidated cost evidence \/ Not payable/);
      assert.equal(await page.getByRole('button', { name: /wire|pay bill|validate bill|send payment/i }).count(), 0);
    });
    await test('source bill link returns exact bill identity without a fetch', async () => {
      await noFetch(() => page.getByRole('button', { name: 'Bill', exact: true }).click());
      assert.deepEqual(await page.evaluate(() => window.fixtureBills), [{ id: billId, bill_number: 'F-14488', title: 'Fixture Carrier' }]);
      assert(await page.getByRole('button', { name: 'Add receipt', exact: true }).isDisabled());
      await refresh();
    });
    await test('current receipt supplies original scan-in pounds/version; draft receipt disabled', async () => {
      await page.getByRole('button', { name: 'Add receipt', exact: true }).click();
      await receiptSelect(1).selectOption('r1');
      assert.equal(await page.getByLabel('Covered pounds 1').inputValue(), '400');
      assert(await page.getByLabel('Covered pounds 1').getAttribute('readonly') !== null);
      assert(await receiptSelect(1).locator('option[value="r-draft"]').evaluate(node => node.disabled), 'Draft receipt option must carry native disabled');
      assert.match(await receiptSelect(1).locator('option[value="r1"]').innerText(), /80222971.*400 lb/);
    });
    await test('amount validation blocks fractional cents/negative/over-budget and makes no request', async () => {
      await noFetch(async () => {
        for (const value of ['1.005', '-1', '401', 'NaN', '1,20']) {
          await page.getByLabel('Allocated USD 1', { exact: true }).fill(value);
          await reasonInput().fill('Synthetic reviewed mapping'); assert(await saveButton().isDisabled(), value);
          assert(await page.getByLabel('Allocation issues').isVisible(), value);
        }
        await page.getByLabel('Allocated USD 1', { exact: true }).fill('400.00'); assert(await saveButton().isEnabled());
      });
    });
    await test('preview conserves bill cost across sold/stock/in-house/unresolved', async () => {
      const breakdown = page.getByRole('region', { name: 'Proposed cost breakdown' });
      for (const [label, amount] of [['Sold', '$100.00'], ['Stock', '$200.00'], ['In-house', '$50.00'], ['Unresolved', '$50.00']]) {
        assert.equal(await breakdown.locator('dl div').filter({ has: page.locator('dt', { hasText: new RegExp('^' + label + '$') }) }).locator('dd').innerText(), amount);
      }
      await breakdown.getByText('Sold releases (1)', { exact: true }).click();
      assert.match(await breakdown.innerText(), /1002-1159/); assert.match(await breakdown.innerText(), /\$100\.00/);
      assert.match(await breakdown.innerText(), /Unresolved cost has no confirmed shipment attribution/);
    });
    await test('partial pounds validation and duplicate receipt prevention', async () => {
      await noFetch(async () => {
        await page.locator('label').filter({ hasText: /^Coverage/ }).locator('select').selectOption('partial_weight');
        for (const weight of ['0', '401', '1.0000001', '-1']) { await page.getByLabel('Covered pounds 1').fill(weight); assert(await saveButton().isDisabled(), weight); }
        await page.getByLabel('Covered pounds 1').fill('200'); assert(await saveButton().isEnabled());
        await page.getByRole('button', { name: 'Add receipt', exact: true }).click();
        assert(await receiptSelect(2).locator('option[value="r1"]').evaluate(node => node.disabled), 'Duplicate receipt option must carry native disabled');
        await page.getByRole('button', { name: 'Remove allocation 2 from draft', exact: true }).click();
        await page.locator('label').filter({ hasText: /^Coverage/ }).locator('select').selectOption('full_receipt');
        assert.equal(await page.getByLabel('Covered pounds 1').inputValue(), '400');
      });
    });
    await test('dirty line switch and refresh cancellation preserve draft', async () => {
      const count = requests.length;
      assert.match((await dialog(false, () => secondButton().click()))[0], /Discard.*unsaved/);
      assert.equal(await page.getByLabel('Allocated USD 1', { exact: true }).inputValue(), '400.00');
      await dialog(false, () => page.getByRole('button', { name: 'Refresh mappings', exact: true }).click());
      assert.equal(requests.length, count); assert.equal(await changes(), 0);
    });
    await test('dirty close and Escape cancellation preserve draft; keyboard focus works', async () => {
      await dialog(false, () => page.getByRole('button', { name: 'Close inbound cost mappings', exact: true }).click());
      await reasonInput().focus(); await dialog(false, () => page.keyboard.press('Escape'));
      assert.equal(await page.evaluate(() => window.fixtureClosed), 0);
      assert.equal(await page.getByLabel('Allocated USD 1', { exact: true }).inputValue(), '400.00');
      await saveButton().focus(); assert(await saveButton().evaluate(node => node === document.activeElement));
      await page.keyboard.press('Tab'); assert(await page.getByRole('button', { name: 'Close inbound cost mappings', exact: true }).count() === 1);
    });
    await test('valid save uses current source/revision/snapshot and fires onChanged once without reloading', async () => {
      const before = requests.length;
      await saveButton().click(); await page.getByRole('status').filter({ hasText: 'Mapping saved (revision 1)' }).waitFor();
      assert.equal(requests.length, before + 1); const payload = requests.at(-1).body;
      assert.equal(payload.action, 'save'); assert.equal(payload.source, source); assert.equal(payload.revision, 0);
      assert.equal(payload.bill_line_id, lineId); assert.deepEqual(payload.bill_snapshot, fixtures().lines[0].snapshot);
      assert.deepEqual(payload.parts, [{ receipt_id: 'r1', receipt_version: 7, receipt_hash: 'current-original-scan-in-basis', amount_cents: 40000, covered_weight_lb: 400, coverage_kind: 'full_receipt' }]);
      assert.equal(await changes(), 1); assert(await saveButton().isDisabled());
      assert.match(await page.getByRole('status').innerText(), /Report results have not been refreshed/);
      await page.waitForTimeout(250); assert.equal(requests.length, before + 1);
      assert(requests.every(row => row.path === '/api/accounting/inbound-cost-mappings'));
    });
    await test('successful save requires explicit refresh before another change', async () => {
      assert(await page.getByRole('button', { name: 'Add receipt', exact: true }).isDisabled());
      const before = requests.length; await refresh(); assert.equal(requests.length, before + 1);
      assert(await page.getByRole('button', { name: 'Add receipt', exact: true }).isEnabled());
      assert.equal(await changes(), 1);
    });
    await test('save 409 preserves draft and blocks repeat save without false success', async () => {
      await loadDraft('conflict'); await saveButton().click(); await page.getByRole('alert').filter({ hasText: 'INBOUND_CONFLICT' }).waitFor();
      assert.equal(await page.getByLabel('Allocated USD 1').inputValue(), '400.00');
      assert.equal(await reasonInput().inputValue(), 'Match original inbound load costs');
      assert.equal(await changes(), 1, 'A conflicting save marks the report stale once, without claiming success');
      assert(await saveButton().isDisabled());
      assert.equal(requests.length, 2); assert(!/Mapping saved/.test(await page.locator('body').innerText()));
    });
    for (const failureMode of ['uncertain', 'malformed']) await test(failureMode + ' save confirmation retains draft and marks report stale once without claiming success', async () => {
      await loadDraft(failureMode); await saveButton().click(); await page.getByRole('alert').waitFor();
      assert.equal(await page.getByLabel('Allocated USD 1').inputValue(), '400.00');
      assert.equal(await reasonInput().inputValue(), 'Match original inbound load costs');
      assert.equal(await changes(), 1, 'Uncertain commit must mark the report stale, not claim success or refetch');
      assert(await saveButton().isDisabled()); assert.equal(requests.length, 2);
      assert.match(await page.getByRole('alert').innerText(), /confirmation|may have been saved/i);
      assert(!/Mapping saved \(revision/.test(await page.locator('body').innerText()));
    });
    await test('save in flight disables duplicate submission and close; deactivation suppresses late success', async () => {
      await loadDraft('hold'); await saveButton().click();
      await page.getByRole('button', { name: 'Saving...', exact: true }).waitFor();
      assert(await page.getByRole('button', { name: 'Saving...', exact: true }).isDisabled());
      assert(await page.getByRole('button', { name: 'Close inbound cost mappings', exact: true }).isDisabled());
      await page.keyboard.press('Escape'); assert.equal(await page.evaluate(() => window.fixtureClosed), 0);
      await page.evaluate(() => window.setFixtureActive(false));
      await page.getByRole('heading', { name: 'Inbound trucking allocations', exact: true }).waitFor({ state: 'hidden' });
      assert.equal(await changes(), 1, 'Interrupted save conservatively marks report stale once');
      assert.equal(requests.filter(row => row.body.action === 'save').length, 1);
      assert(releaseSave, 'Held save reached API fixture'); releaseSave(); releaseSave = null;
      await page.waitForTimeout(150); assert.equal(await changes(), 1, 'Late answer cannot fire another change');
      await page.evaluate(() => window.setFixtureActive(true)); await page.getByRole('button', { name: 'Save allocation', exact: true }).waitFor();
      assert(await saveButton().isDisabled()); assert.equal(await page.getByLabel('Allocated USD 1').inputValue(), '400.00');
      assert.match(await page.locator('body').innerText(), /Loaded evidence needs refresh/);
      assert.match(await page.getByRole('alert').innerText(), /save response was interrupted.*may have been saved/i);
      assert(!/Mapping saved \(revision/.test(await page.locator('body').innerText()));
    });
    await test('unmount during save aborts display updates and late callbacks', async () => {
      await loadDraft('hold'); await saveButton().click(); await page.getByRole('button', { name: 'Saving...', exact: true }).waitFor();
      await page.evaluate(() => window.setFixtureOpen(false)); await page.getByRole('button', { name: 'Reopen mappings', exact: true }).waitFor();
      assert(releaseSave); releaseSave(); releaseSave = null; await page.waitForTimeout(150);
      assert.equal(await changes(), 1, 'Unmounted uncertain save marks report stale once, not success');
      assert.equal(requests.filter(row => row.body.action === 'save').length, 1);
      await noFetch(() => page.getByRole('button', { name: 'Reopen mappings', exact: true }).click());
      await page.getByText('No mappings loaded.', { exact: true }).waitFor();
    });
    await test('uninstalled SQL gives explicit unavailable state and no false success', async () => {
      await reset('uninstalled'); await page.getByRole('button', { name: 'Refresh mappings', exact: true }).click();
      await page.getByRole('alert').filter({ hasText: 'not installed' }).waitFor();
      assert.equal(await changes(), 0); assert.equal(await saveButton().count(), 0); assert.equal(requests.length, 1);
    });
    await test('unavailable SQL during save preserves unsaved allocations and reason', async () => {
      await loadDraft('uninstalled'); await saveButton().click(); await page.getByRole('alert').filter({ hasText: 'not installed' }).waitFor();
      assert.equal(await page.getByLabel('Allocated USD 1').inputValue(), '400.00');
      assert.equal(await reasonInput().inputValue(), 'Match original inbound load costs');
      assert(await saveButton().isDisabled()); assert.equal(await changes(), 1); assert.equal(requests.length, 2);
      assert(!/Mapping saved \(revision/.test(await page.locator('body').innerText()));
    });
    await test('failed explicit refresh keeps draft and never marks saved', async () => {
      await loadDraft('uninstalled');
      await dialog(true, () => page.getByRole('button', { name: 'Refresh mappings', exact: true }).click());
      await page.getByRole('alert').filter({ hasText: 'not installed' }).waitFor();
      assert.equal(await page.getByLabel('Allocated USD 1').inputValue(), '400.00');
      assert.equal(await reasonInput().inputValue(), 'Match original inbound load costs');
      assert(await saveButton().isDisabled()); assert.equal(await changes(), 0);
    });
    await test('access denial cannot show data or save controls', async () => {
      await reset('denied'); await page.getByRole('button', { name: 'Refresh mappings', exact: true }).click();
      await page.getByRole('alert').filter({ hasText: 'access are required' }).waitFor();
      assert.equal(await lineButton().count(), 0); assert.equal(await changes(), 0); assert.equal(await saveButton().count(), 0);
    });
    await test('access revoked during save purges private evidence without false success', async () => {
      await loadDraft('denied'); await saveButton().click(); await page.getByRole('alert').filter({ hasText: 'access are required' }).waitFor();
      assert.equal(await lineButton().count(), 0); assert.equal(await reasonInput().count(), 0);
      assert.equal(await saveButton().count(), 0); assert.equal(await changes(), 1);
      assert.equal(requests.length, 2); assert(!/Mapping saved \(revision/.test(await page.locator('body').innerText()));
    });
    await test('changing loaded dates blocks stale saves without automatically reloading', async () => {
      await loadDraft();
      await noFetch(async () => {
        await page.getByLabel('Bill date from').fill('2026-05-01');
        assert(await saveButton().isDisabled());
        assert.match(await page.locator('body').innerText(), /Date filters changed. Loaded evidence is unchanged/);
        assert.equal(await page.getByLabel('Allocated USD 1').inputValue(), '400.00');
      });
    });
    await test('read-only server scope shows evidence without enabled mutation controls', async () => {
      const readonly = fixtures(); readonly.can_manage = false;
      await reset('success', readonly); await refresh(); await lineButton().click();
      await page.getByText('Read-only access', { exact: true }).waitFor();
      assert(await page.getByRole('button', { name: 'Add receipt', exact: true }).isDisabled());
      assert(await saveButton().isDisabled()); assert(await reasonInput().isDisabled());
      assert.equal(requests.length, 1); assert.equal(await changes(), 0);
    });
    await test('saved mapping revision and source snapshots are retained in replacement payload', async () => {
      const saved = fixtures(); saved.lines[0].mapping = { revision: 4, parts: [{ receipt_id: 'r1', amount_cents: 20000, covered_weight_lb: 200, coverage_kind: 'partial_weight' }], flags: [] };
      await reset('success', saved); await refresh(); await lineButton().click();
      assert.equal(await page.getByLabel('Allocated USD 1').inputValue(), '200.00');
      assert.equal(await page.getByLabel('Covered pounds 1').inputValue(), '200');
      await reasonInput().fill('Update reviewed partial receipt'); await saveButton().click();
      await page.getByRole('status').filter({ hasText: 'revision 5' }).waitFor();
      assert.equal(requests.at(-1).body.revision, 4); assert.equal(await changes(), 1);
    });
    await test('retirement confirmation keeps history and sends empty replacement set', async () => {
      const saved = fixtures(); saved.lines[0].mapping = { revision: 4, parts: [{ receipt_id: 'r1', amount_cents: 20000, covered_weight_lb: 200, coverage_kind: 'partial_weight' }], flags: [] };
      await reset('success', saved); await refresh(); await lineButton().click(); await reasonInput().fill('Retire superseded mapping');
      const retire = page.getByRole('button', { name: 'Retire mapping', exact: true });
      await dialog(false, () => retire.click()); assert.equal(requests.length, 1);
      await dialog(true, () => retire.click()); await page.getByRole('status').filter({ hasText: 'Mapping retired' }).waitFor();
      assert.deepEqual(requests.at(-1).body.parts, []); assert.equal(await changes(), 1);
    });
    for (const width of [1440, 390, 320]) await test('real panel responsive screenshot and bounds at ' + width, async () => {
      await page.setViewportSize({ width, height: width === 1440 ? 1000 : 900 });
      await loadDraft();
      await page.getByText('Sold releases (1)', { exact: true }).click();
      await page.screenshot({ path: path.join(output, 'mapping-preview-' + width + '.png'), fullPage: true });
      const bounds = await page.evaluate(() => {
        const bad = [];
        for (const node of document.querySelectorAll('button,input,select,textarea,h2,h3,h4')) {
          const rect = node.getBoundingClientRect(); if (!rect.width || !rect.height) continue;
          if (rect.left < -1 || rect.right > innerWidth + 1) bad.push({ tag: node.tagName, text: (node.textContent || node.getAttribute('aria-label') || '').slice(0, 75), left: rect.left, right: rect.right });
        }
        return { viewport: innerWidth, scroll: document.documentElement.scrollWidth, bad };
      });
      fs.writeFileSync(path.join(output, 'bounds-' + width + '.json'), JSON.stringify(bounds, null, 2));
      assert.equal(bounds.bad.length, 0, JSON.stringify(bounds.bad)); assert(bounds.scroll <= width + 1, 'Page overflows horizontally: ' + bounds.scroll);
    });
    await test('enabled input values remain readable against the real Hub global CSS', async () => {
      const contrast = await page.evaluate(() => {
        const rgb = value => (value.match(/[\d.]+/g) || []).map(Number);
        const luminosity = color => color.slice(0, 3).map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4)).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
        return [...document.querySelectorAll('input,select,textarea')].filter(node => !node.matches(':disabled') && node.value).map(node => {
          const style = getComputedStyle(node); let background = [255, 255, 255];
          for (let parent = node; parent; parent = parent.parentElement) {
            const color = rgb(getComputedStyle(parent).backgroundColor);
            if (color.length === 3 || color[3] === 1) { background = color; break; }
          }
          const fg = luminosity(rgb(style.color)), bg = luminosity(background);
          return { field: node.getAttribute('aria-label') || node.type || node.tagName, color: style.color, background,
            ratio: (Math.max(fg, bg) + .05) / (Math.min(fg, bg) + .05) };
        });
      });
      fs.writeFileSync(path.join(output, 'input-contrast.json'), JSON.stringify(contrast, null, 2));
      assert.deepEqual(contrast.filter(row => row.ratio < 4.5), [], 'Enabled fields must meet readable contrast');
    });
    await test('dirty accepted close invokes callback once and stops no extra requests', async () => {
      const before = requests.length; await dialog(true, () => page.getByRole('button', { name: 'Close inbound cost mappings', exact: true }).click());
      await page.getByRole('button', { name: 'Reopen mappings', exact: true }).waitFor();
      assert.equal(await page.evaluate(() => window.fixtureClosed), 1); assert.equal(requests.length, before);
    });
    assert.equal(external.length, 0, 'No external network requests');
    assert.equal(errors.length, 0, 'No browser JS errors: ' + errors.join('; '));
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
    console.log('Closed fixture browser and localhost server.');
    fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ passed: results.length, failed: failures.length, results, failures, errors, external }, null, 2));
    console.log('Artifacts: ' + output);
  }
  assert.equal(failures.length, 0, failures.map(row => row.name).join('; '));
  console.log(results.length + ' UI checks passed');
}
main().catch(error => { console.error(error.stack); process.exitCode = 1; });

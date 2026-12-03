// Actual React panel, hubFetch, Lucide and Hub CSS. Auth/API fixtures only; no external requests or business writes.
// Run with PLAYWRIGHT_MODULE_PATH if Playwright is supplied by the desktop runtime.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const repo = path.resolve(__dirname, '..'), req = createRequire(path.join(repo, 'package.json'));
const babel = req('next/dist/compiled/babel/core');
const output = process.env.INBOUND_ORDER_UI_QA_OUTPUT || fs.mkdtempSync(path.join(os.tmpdir(), 'inbound-order-ui-'));
const panelPath = 'src/components/InboundOrderEvidencePanel.jsx', endpoint = '/api/accounting/inbound-order-evidence';
const source = 'nextrade-live', read = file => fs.readFileSync(path.join(repo, file), 'utf8');
const clone = value => JSON.parse(JSON.stringify(value));
function fixtures(total = 4) {
  const orders = Array.from({ length: total }, (_, index) => ({ source, section: 'main', order_id: index + 1,
    release_number: '1002-' + (1159 + index), customer_name: ['MAA KIRPA', 'ELITE PAPER', 'HANCO Ltd', 'Fixture Conflict Customer'][index] || 'Customer ' + (index + 1),
    status: 'shipped', shipped_date: '2026-06-24', conflict: index === 3, flags: [], eligible: index !== 3,
    evidence: { source, order_id: String(index + 1), order: null, read_id: null, checked_at: null, generated_at: null,
      usable_for_costing: false, flags: ['order_membership_not_checked'], as_of_snapshot: true } }));
  return { ok: true, source, from: '2026-06-01', to: '2026-06-30', warehouse_read: false, orders, can_refresh: true, history_floor: null };
}
function refreshed(ids, partial = false) {
  const orders = ids.map((id, index) => ({ source, order_id: id, section: 'main', state: 'present', release_number: '1002-' + (1158 + Number(id)),
      status: 'shipped', shipped_date: '2026-06-24', is_draft: false, in_house_order: false,
      link_count: 2, links: [{ link_id: '501', scan_in_id: '101', receipt_id: '11' }, { link_id: '502', scan_in_id: '102', receipt_id: '12' }],
      read_complete: !(partial && index === 0), usable_for_costing: !(partial && index === 0),
      flags: partial && index === 0 ? ['order_membership_incomplete'] : [], source_scanned_weight_lb: partial && index === 0 ? null : 301 }));
  return { ok: true, source, warehouse_read: true, complete: !partial, can_refresh: true, history_floor: null, orders,
    attempted_order_ids: [...ids], completed_order_ids: [...ids],
    results: orders.map((order, index) => ({ ok: true, attempted: true, source, order_id: order.order_id, order,
      read_id: 31 + index, checked_at: new Date(Date.parse('2026-12-03T12:01:00Z') + index * 3600000).toISOString(),
      generated_at: new Date(Date.parse('2026-12-03T12:00:00Z') + index * 3600000).toISOString(),
      usable_for_costing: order.usable_for_costing, flags: order.flags, counts: {}, as_of_snapshot: true })) };
}
function bundle(entry) {
  const modules = new Map(), css = [];
  function visit(file) {
    if (modules.has(file)) return;
    modules.set(file, '');
    if (file.endsWith('.module.css')) {
      const body = read(file); css.push(body);
      modules.set(file, 'module.exports=' + JSON.stringify(Object.fromEntries([...body.matchAll(/\.([a-zA-Z][\w-]*)/g)].map(m => [m[1], m[1]])))); return;
    }
    const code = babel.transformSync(read(file), { babelrc: false, configFile: false,
      presets: [req('next/dist/compiled/babel/preset-react')], plugins: [req('next/dist/compiled/babel/plugin-transform-modules-commonjs')] }).code;
    const dependencies = {};
    for (const match of code.matchAll(/require\(["']([^"']+)["']\)/g)) {
      const name = match[1]; if (!name.startsWith('.')) continue;
      const base = path.posix.normalize(path.posix.join(path.posix.dirname(file), name));
      if (base === 'src/lib/supabase') { dependencies[name] = 'fixture-auth'; continue; }
      const found = [base, base + '.js', base + '.jsx'].find(candidate => fs.existsSync(path.join(repo, candidate)));
      assert(found, 'Unresolved dependency ' + name); dependencies[name] = found; visit(found);
    }
    modules.set(file, 'const require=name=>load((' + JSON.stringify(dependencies) + ')[name]||name);\n' + code);
  }
  visit(entry);
  const script = 'const definitions={' + [...modules].map(([file, code]) => JSON.stringify(file) + ':function(module,exports){' + code + '\n}').join(',') + '};\n'
    + `const cache={};function load(name){if(name==='react')return React;if(name==='lucide-react')return LucideReact;
      if(name==='fixture-auth')return {supabase:{auth:{getSession:async()=>({data:{session:{access_token:'local-fixture-token'}}})}}};
      if(cache[name])return cache[name].exports;if(!definitions[name])throw Error('Unknown module '+name);
      const module={exports:{}};cache[name]=module;definitions[name](module,module.exports);return module.exports;}
      window.fixtureChanges=[];window.fixtureClosed=0;
      function App(){const [open,setOpen]=React.useState(true),[active,setActive]=React.useState(true);
        const [profile,setProfile]=React.useState({id:'fixture-user',role:'super_admin'});
        const [period,setPeriod]=React.useState({from:'2026-06-01',to:'2026-06-30'});
        window.setFixtureOpen=setOpen;window.setFixtureActive=setActive;window.setFixtureProfile=setProfile;window.setFixturePeriod=setPeriod;
        return open?React.createElement(load(${JSON.stringify(entry)}).default,{...period,userProfile:profile,active,
          onChanged:()=>window.fixtureChanges.push(profile?.id||null),onClose:()=>{window.fixtureClosed++;setOpen(false);}})
          :React.createElement('button',{onClick:()=>setOpen(true)},'Reopen evidence');}
      ReactDOM.createRoot(document.getElementById('app')).render(React.createElement(App));`;
  return { script, css: css.join('\n') };
}

async function main() {
  fs.mkdirSync(output, { recursive: true }); console.log('Artifacts: ' + output);
  const playwright = process.env.PLAYWRIGHT_MODULE_PATH ? require(process.env.PLAYWRIGHT_MODULE_PATH) : req('playwright');
  const packed = bundle(panelPath), tree = req('postcss').parse(read('src/app/globals.css'));
  tree.walkAtRules('import', rule => rule.remove());
  const globalCss = (await req('postcss')([req('tailwindcss')({ content: [{ raw: read(panelPath), extension: 'jsx' }], theme: { extend: {} }, plugins: [] })]).process(tree, { from: undefined })).css;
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
  const results = [], failures = [], external = [], errors = [], requests = [], allRequests = [];
  let browser, releaseHeld;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + server.address().port;
    const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
    browser = await playwright.chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || (fs.existsSync(edge) ? edge : undefined) });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
    const page = await context.newPage(); page.setDefaultTimeout(5000);
    page.on('pageerror', error => errors.push(error.message));
    let mode = 'success', data = fixtures();
    await context.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== origin) { external.push(request.url()); return route.abort('blockedbyclient'); }
      if (!url.pathname.startsWith('/api/')) return route.continue();
      const body = request.postDataJSON(), entry = { path: url.pathname, method: request.method(), body, authorization: request.headers().authorization };
      requests.push(entry); allRequests.push(entry);
      if (url.pathname !== endpoint) return route.fulfill({ status: 500, json: { ok: false, error: 'Unexpected API' } });
      const heldMode = mode;
      if (mode === 'denied' || mode === 'unauthenticated') return route.fulfill({ status: mode === 'denied' ? 403 : 401, json: { ok: false, error: 'Order evidence access denied.' } });
      if (mode === 'unavailable') return route.fulfill({ status: 503, json: { ok: false, installed: false, error: 'Order evidence storage is not installed.' } });
      if (mode === 'badjson') return route.fulfill({ status: 200, contentType: 'text/plain', body: 'not JSON' });
      if (mode === 'hold' || mode === 'hold-list') await new Promise(resolve => { releaseHeld = resolve; });
      if (body.action === 'refresh') {
        if (heldMode === 'network') return route.abort('failed');
        if (heldMode === 'uncertain') return route.fulfill({ status: 503, json: { ok: false, error: 'Order evidence completion was not confirmed.' } });
        if (heldMode === 'conflict') return route.fulfill({ status: 409, json: { ok: false, error: 'Warehouse source changed.' } });
        const answer = refreshed(body.order_ids, heldMode === 'partial');
        if (heldMode === 'malformed') answer.results = [];
        if (heldMode === 'wrong-source') answer.source = 'nextrade-staging';
        if (heldMode === 'duplicate') answer.results = answer.results.map(() => answer.results[0]);
        if (heldMode === 'duplicate-read') answer.results[1].read_id = answer.results[0].read_id;
        if (heldMode === 'mismatched-proof') answer.results[0].order = { ...answer.results[0].order, order_id: '999' };
        if (heldMode === 'missing-snapshot') answer.results[0].generated_at = null;
        if (['failed-order', 'all-failed', 'false-complete', 'false-failure'].includes(heldMode)) {
          answer.results = answer.results.map((row, index) => index === 0 || heldMode === 'all-failed'
            ? { ...row, ok: false, order: null, generated_at: null, usable_for_costing: false,
              flags: ['latest_order_check_failed'], error: 'Warehouse order evidence could not be verified.' } : row);
          answer.orders = answer.results.filter(row => row.ok).map(row => row.order);
          answer.completed_order_ids = answer.results.filter(row => row.ok).map(row => row.order_id);
          answer.complete = heldMode === 'false-complete';
          if (heldMode === 'false-failure') answer.results[0].usable_for_costing = true;
        }
        if (heldMode === 'false-completed-ids') answer.completed_order_ids = [];
        if (heldMode === 'readonly-refresh') answer.can_refresh = false;
        return route.fulfill({ json: answer }).catch(() => {});
      }
      const answer = { ...clone(data), from: data.history_floor && data.history_floor > body.from ? data.history_floor : body.from, to: body.to };
      if (heldMode === 'malformed-list') answer.orders.push(clone(answer.orders[0]));
      return route.fulfill({ json: answer }).catch(() => {});
    });
    const loadButton = () => page.getByRole('button', { name: 'Load orders', exact: true });
    const refreshButton = () => page.getByRole('button', { name: 'Refresh selected', exact: true });
    const closeButton = () => page.getByRole('button', { name: 'Close order receipt evidence', exact: true });
    const selectOrder = id => page.getByRole('checkbox', { name: new RegExp('^Select 1002-' + (1158 + id) + ' -') });
    const all = () => page.getByRole('checkbox', { name: 'Select all eligible visible orders, up to 5', exact: true });
    const changes = () => page.evaluate(() => window.fixtureChanges);
    const reset = async (next = 'success', payload = fixtures()) => {
      if (releaseHeld) { releaseHeld(); releaseHeld = null; }
      mode = next; data = payload; await page.goto(origin); requests.length = 0; await loadButton().waitFor();
    };
    const load = async () => { await loadButton().click(); await page.getByRole('status').filter({ hasText: 'Orders loaded.' }).waitFor(); };
    const ready = async (next = 'success', payload) => { await reset('success', payload); await load(); await selectOrder(1).check(); mode = next; };
    const noRequest = async action => { const count = requests.length; await action(); await page.waitForTimeout(100); assert.equal(requests.length, count); };
    const dialog = async (accepted, action) => {
      const got = page.waitForEvent('dialog'); const actionPromise = action(); const item = await got;
      assert.equal(item.type(), 'confirm'); accepted ? await item.accept() : await item.dismiss(); await actionPromise; return item.message();
    };
    async function test(name, fn) {
      try { await fn(); results.push(name); console.log('PASS ' + name); }
      catch (error) { failures.push({ name, error: error.stack }); console.error('FAIL ' + name + ': ' + error.message); await page.screenshot({ path: path.join(output, 'failure-' + failures.length + '.png'), fullPage: true }); }
    }
    await test('mount and filter/active/period changes never fetch; initial heading has focus', async () => {
      await reset(); await page.waitForTimeout(150); assert.equal(requests.length, 0);
      assert(await page.getByRole('heading', { name: 'Pallet-to-inbound links' }).evaluate(node => document.activeElement === node));
      await noRequest(async () => {
        await page.getByLabel('Shipped from', { exact: true }).fill('2026-05-01');
        await page.evaluate(() => window.setFixtureActive(false)); await page.evaluate(() => window.setFixtureActive(true));
        await page.evaluate(() => window.setFixturePeriod({ from: '2026-06-01', to: '2026-06-30' }));
      });
    });
    await test('explicit Load orders sends one authenticated list request with no warehouse read', async () => {
      await reset(); await load(); assert.equal(requests.length, 1);
      assert.deepEqual(requests[0].body, { action: 'list', from: '2026-06-01', to: '2026-06-30', user_id: 'fixture-user' });
      assert.equal(requests[0].authorization, 'Bearer local-fixture-token'); assert.equal(requests[0].method, 'POST');
      await page.getByText('MAA KIRPA', { exact: true }).waitFor(); await page.getByText('1002-1159', { exact: true }).waitFor();
      assert.match(await page.locator('body').innerText(), /Stored, dated evidence/); assert.equal((await changes()).length, 0);
    });
    await test('eligible-only selection, local filters, clear selection and details do not request', async () => {
      await noRequest(async () => {
        assert(await selectOrder(4).isDisabled()); await selectOrder(1).check(); assert(await all().evaluate(el => el.indeterminate));
        await page.getByLabel('Find an order').fill('ELITE'); await selectOrder(2).check();
        assert.match(await page.locator('body').innerText(), /2 selected \/ 1 hidden by filters/);
        await page.getByLabel('Find an order').fill(''); await page.getByLabel('Evidence status').selectOption('checked');
        await page.getByText('No orders match these filters.').waitFor(); await page.getByLabel('Evidence status').selectOption('all');
        await page.locator('summary').first().click(); await page.getByRole('button', { name: 'Clear selection', exact: true }).click();
        assert(await refreshButton().isDisabled());
      });
    });
    await test('manual Select all caps at 5, blocks the sixth eligible order, and never selects ineligible rows', async () => {
      await reset('success', fixtures(7)); await load(); await all().click();
      const checked = page.locator('tbody input[type=checkbox]:checked'); assert.equal(await checked.count(), 5);
      assert(await all().evaluate(node => node.indeterminate), 'The cap leaves a partial, not falsely all-selected, checkbox');
      assert(!(await selectOrder(4).isChecked())); assert(await selectOrder(7).isDisabled());
      assert.match(await page.locator('body').innerText(), /Selection limit reached/);
      await selectOrder(1).uncheck(); assert(await selectOrder(7).isEnabled()); await selectOrder(7).check();
      assert.equal(requests.length, 1);
      await refreshButton().click(); await page.getByRole('status').filter({ hasText: '5 orders checked.' }).waitFor();
      assert.deepEqual(requests[1].body.order_ids, ['2', '3', '5', '6', '7']); assert.equal(requests.length, 2);
    });
    await test('manual filtered selection includes hidden IDs in the five-order limit', async () => {
      await reset('success', fixtures(9)); await load(); await selectOrder(1).check(); await selectOrder(2).check();
      await page.getByLabel('Find an order').fill('Customer'); await all().click();
      assert.match(await page.locator('body').innerText(), /5 selected \/ 2 hidden by filters/);
      assert(await selectOrder(9).isDisabled()); await page.getByLabel('Find an order').fill('');
      assert.equal(await page.locator('tbody input[type=checkbox]:checked').count(), 5); assert.equal(requests.length, 1);
    });
    await test('identical customer and release labels stay distinct by order identity', async () => {
      const same = fixtures(); same.orders[1].customer_name = same.orders[0].customer_name;
      same.orders[1].release_number = same.orders[0].release_number;
      await reset('success', same); await load();
      await page.getByRole('checkbox', { name: 'Select 1002-1159 - MAA KIRPA (order 1)', exact: true }).check();
      await page.getByRole('checkbox', { name: 'Select 1002-1159 - MAA KIRPA (order 2)', exact: true }).check();
      await refreshButton().click(); await page.getByRole('status').filter({ hasText: '2 orders checked.' }).waitFor();
      assert.deepEqual(requests[1].body.order_ids, ['1', '2']);
      assert.equal(await page.getByRole('row').filter({ hasText: 'MAA KIRPA' }).count(), 2);
      for (const id of [1, 2]) assert.match(await page.getByRole('row').filter({ hasText: `Order ${id} /` }).innerText(), /Checked/);
      assert.equal(requests.length, 2);
    });
    await test('selected orders require confirmation before reload/close/Escape; cancellation keeps selection', async () => {
      await ready(); const count = requests.length;
      assert.match(await dialog(false, () => loadButton().click()), /Clear the selected/);
      await dialog(false, () => closeButton().click()); await selectOrder(1).focus(); await dialog(false, () => page.keyboard.press('Escape'));
      assert(await selectOrder(1).isChecked()); assert.equal(requests.length, count); assert.equal(await page.evaluate(() => window.fixtureClosed), 0);
    });
    await test('explicit refresh sends exact selected IDs/source/period, updates status and date, notifies once, never reloads list', async () => {
      await ready(); await selectOrder(2).check(); await refreshButton().click();
      await page.getByRole('status').filter({ hasText: '2 orders checked.' }).waitFor();
      assert.equal(requests.length, 2); assert.deepEqual(requests[1].body, { action: 'refresh', from: '2026-06-01', to: '2026-06-30', source,
        order_ids: ['1', '2'], user_id: 'fixture-user' });
      const row = page.getByRole('row').filter({ hasText: 'MAA KIRPA' });
      assert.match(await row.innerText(), /Checked/); assert.match(await row.innerText(), /As-of evidence/);
      await row.locator('summary').click(); assert.match(await row.innerText(), /301/); assert.match(await row.innerText(), /Warehouse snapshot/);
      assert.deepEqual(await changes(), ['fixture-user']); assert(await refreshButton().isDisabled());
      await page.waitForTimeout(150); assert.equal(requests.length, 2);
    });
    await test('partial warehouse result updates review flags without claiming every order is ready', async () => {
      await ready('partial'); await selectOrder(2).check(); await refreshButton().click(); await page.getByRole('status').filter({ hasText: '1 needs review.' }).waitFor();
      const row = page.getByRole('row').filter({ hasText: 'MAA KIRPA' }); assert.match(await row.innerText(), /Needs review/);
      await row.locator('summary').click(); assert.match(await row.innerText(), /Incomplete order membership/);
      assert.match(await page.getByRole('row').filter({ hasText: 'ELITE PAPER' }).innerText(), /Checked/);
      assert.equal((await changes()).length, 1); assert.equal(requests.length, 2);
    });
    await test('batch rows show their own saved check and snapshot times', async () => {
      await ready(); await selectOrder(2).check(); await refreshButton().click();
      await page.getByRole('status').filter({ hasText: '2 orders checked.' }).waitFor();
      for (const result of refreshed(['1', '2']).results) {
        const row = page.getByRole('row').filter({ hasText: `Order ${result.order_id} /` });
        const labels = await page.evaluate(values => values.map(value => new Date(value).toLocaleString('en-US', {
          year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
        })), [result.checked_at, result.generated_at]);
        assert((await row.locator('[data-label="Last checked"]').innerText()).includes(labels[0]));
        await row.locator('summary').click(); assert((await row.innerText()).includes('Warehouse snapshot: ' + labels[1]));
      }
      assert.equal(requests.length, 2);
    });
    await test('confirmed partial failure replaces older checked evidence only for the failed order and never retries', async () => {
      const previous = fixtures(); previous.orders[0].evidence = refreshed(['1']).results[0];
      await ready('failed-order', previous); await selectOrder(2).check(); await refreshButton().click();
      await page.getByRole('status').filter({ hasText: '1 order checked.' }).waitFor();
      assert.match(await page.getByRole('alert').innerText(), /1 order check failed.*no longer usable/);
      const failed = page.getByRole('row').filter({ hasText: 'Order 1 /' });
      assert.match(await failed.innerText(), /Needs review/); assert.match(await failed.innerText(), /Failed attempt/);
      assert.equal(await failed.getByText('Checked', { exact: true }).count(), 0);
      await failed.locator('summary').click(); assert.match(await failed.innerText(), /Latest warehouse check failed/);
      assert(!(await failed.innerText()).includes('Warehouse snapshot:'));
      assert.match(await page.getByRole('row').filter({ hasText: 'Order 2 /' }).innerText(), /Checked/);
      assert(await selectOrder(1).isChecked()); assert(!(await selectOrder(2).isChecked()));
      assert.deepEqual(await changes(), ['fixture-user']); await page.waitForTimeout(150); assert.equal(requests.length, 2);
      mode = 'success'; await refreshButton().click(); await page.getByRole('status').filter({ hasText: '1 order checked.' }).waitFor();
      assert.deepEqual(requests[2].body.order_ids, ['1']); assert.equal(requests.length, 3);
    });
    await test('all failed batch reports zero checked and retains failed IDs without automatic requests', async () => {
      await ready('all-failed'); await selectOrder(2).check(); await refreshButton().click();
      await page.getByRole('status').filter({ hasText: '0 orders checked.' }).waitFor();
      assert.match(await page.getByRole('alert').innerText(), /2 order checks failed/);
      assert.equal(await page.locator('tbody input[type=checkbox]:checked').count(), 2);
      await page.waitForTimeout(150); assert.equal(requests.length, 2); assert.equal((await changes()).length, 1);
    });
    for (const failureMode of ['uncertain', 'network', 'conflict', 'malformed', 'badjson', 'wrong-source', 'duplicate',
      'duplicate-read', 'mismatched-proof', 'missing-snapshot', 'false-complete', 'false-failure', 'false-completed-ids']) await test(failureMode + ' refresh preserves selection, marks uncertain/stale once, and never retries', async () => {
      await ready(failureMode); await selectOrder(2).check(); await refreshButton().click(); await page.getByRole('alert').waitFor();
      assert(await selectOrder(1).isChecked()); assert(await refreshButton().isDisabled()); assert.deepEqual(await changes(), ['fixture-user']);
      assert.match(await page.locator('body').innerText(), /Refresh not confirmed/);
      assert.match(await page.getByRole('alert').innerText(), /may have been recorded/);
      assert(!/orders checked\./.test(await page.locator('body').innerText()));
      await page.waitForTimeout(150); assert.equal(requests.length, 2);
    });
    await test('a failed refresh overrides previously checked evidence without erasing its historical check time', async () => {
      const previous = fixtures(), saved = refreshed(['1']);
      previous.orders[0].evidence = { source, order_id: '1', order: saved.orders[0], read_id: saved.results[0].read_id,
        checked_at: '2026-06-30T12:00:00Z', generated_at: '2026-06-30T11:59:00Z', usable_for_costing: true, flags: [], as_of_snapshot: true };
      await ready('uncertain', previous);
      const row = page.getByRole('row').filter({ hasText: 'MAA KIRPA' }); assert.match(await row.innerText(), /Checked/);
      await refreshButton().click(); await page.getByRole('alert').waitFor();
      assert.match(await row.innerText(), /Refresh not confirmed/); assert.match(await row.innerText(), /Jun 30, 2026/);
      assert.equal(await row.getByText('Checked', { exact: true }).count(), 0); assert.equal((await changes()).length, 1);
    });
    await test('confirmed permission downgrade disables another refresh without an automatic list reload', async () => {
      await ready('readonly-refresh'); await refreshButton().click(); await page.getByRole('status').filter({ hasText: '1 order checked.' }).waitFor();
      await page.getByText('Read-only access', { exact: true }).waitFor(); assert(await selectOrder(1).isDisabled());
      assert(await all().isDisabled()); assert.equal((await changes()).length, 1); assert.equal(requests.length, 2);
    });
    await test('date changes preserve selection but disable refresh until explicit load; successful load resets selection', async () => {
      await ready(); await noRequest(() => page.getByLabel('Shipped from', { exact: true }).fill('2026-05-01'));
      assert(await refreshButton().isDisabled()); assert(await selectOrder(1).isChecked());
      await dialog(true, () => loadButton().click()); await page.getByRole('status').filter({ hasText: 'Orders loaded.' }).waitFor();
      assert.equal(requests.length, 2); assert.equal(requests[1].body.from, '2026-05-01'); assert(!(await selectOrder(1).isChecked()));
    });
    await test('server read-only scope and history floor are shown; no warehouse refresh can be selected', async () => {
      const limited = fixtures(); limited.can_refresh = false; limited.history_floor = '2026-06-10';
      await reset('success', limited); await load(); await page.getByText('Read-only access', { exact: true }).waitFor();
      assert(await all().isDisabled()); assert(await selectOrder(1).isDisabled()); assert(await refreshButton().isDisabled());
      assert.match(await page.locator('body').innerText(), /History permitted from Jun 10, 2026/); assert.equal(requests.length, 1);
    });
    for (const denial of ['denied', 'unauthenticated']) await test(denial + ' clears previous visible evidence and selected rows', async () => {
      await ready(denial); await refreshButton().click(); await page.getByRole('alert').waitFor();
      assert.equal(await page.getByText('MAA KIRPA', { exact: true }).count(), 0); assert.equal(await selectOrder(1).count(), 0);
      assert.equal(await refreshButton().count(), 0); assert.equal((await changes()).length, 1); assert.equal(requests.length, 2);
    });
    await test('missing storage is explicit unavailable, never a fake empty success', async () => {
      await reset('unavailable'); await loadButton().click(); await page.getByRole('alert').waitFor();
      assert.match(await page.getByRole('alert').innerText(), /unavailable.*Database setup/); assert.equal((await changes()).length, 0);
      assert.equal(await page.getByText('No orders in the permitted shipping period.').count(), 0); assert.equal(requests.length, 1);
    });
    await test('failed or malformed explicit load keeps selection, marks list stale and never refreshes report', async () => {
      await ready('malformed-list'); await dialog(true, () => loadButton().click()); await page.getByRole('alert').waitFor();
      assert(await selectOrder(1).isChecked()); assert(await refreshButton().isDisabled()); assert.equal((await changes()).length, 0);
      assert.equal(requests.length, 2);
    });
    await test('refresh pending disables controls and Escape; hiding marks stale once and ignores late success', async () => {
      await ready('hold'); await refreshButton().click(); await page.getByRole('button', { name: 'Checking warehouse...' }).waitFor();
      assert(await closeButton().isDisabled()); assert(await loadButton().isDisabled()); assert(await selectOrder(1).isDisabled());
      assert(await page.getByLabel('Shipped from', { exact: true }).isDisabled());
      await page.keyboard.press('Escape'); assert.equal(await page.evaluate(() => window.fixtureClosed), 0);
      await page.evaluate(() => window.setFixtureActive(false)); await page.getByRole('heading', { name: 'Pallet-to-inbound links' }).waitFor({ state: 'hidden' });
      assert.deepEqual(await changes(), ['fixture-user']); assert(releaseHeld); releaseHeld(); releaseHeld = null;
      await page.waitForTimeout(100); await page.evaluate(() => window.setFixtureActive(true));
      await page.getByRole('alert').waitFor(); assert.match(await page.getByRole('alert').innerText(), /interrupted.*may have been recorded/);
      assert(await refreshButton().isDisabled()); assert(await selectOrder(1).isChecked()); assert.deepEqual(await changes(), ['fixture-user']); assert.equal(requests.length, 2);
    });
    await test('same-scope unmount during refresh notifies once, reopening never trusts the interrupted operation', async () => {
      await ready('hold'); await refreshButton().click(); await page.getByRole('button', { name: 'Checking warehouse...' }).waitFor();
      await page.evaluate(() => window.setFixtureOpen(false)); await page.getByRole('button', { name: 'Reopen evidence' }).waitFor();
      assert.deepEqual(await changes(), ['fixture-user']); assert(releaseHeld); releaseHeld(); releaseHeld = null;
      await page.waitForTimeout(100); await noRequest(() => page.getByRole('button', { name: 'Reopen evidence' }).click());
      await page.getByText('No orders loaded.', { exact: true }).waitFor(); assert.deepEqual(await changes(), ['fixture-user']);
    });
    await test('profile change during refresh wipes evidence and emits no stale callback into the new scope', async () => {
      await ready('hold'); await refreshButton().click(); await page.getByRole('button', { name: 'Checking warehouse...' }).waitFor();
      await page.evaluate(() => window.setFixtureProfile({ id: 'other-user', role: 'viewer' })); await page.getByText('No orders loaded.', { exact: true }).waitFor();
      assert.equal(await page.getByText('MAA KIRPA', { exact: true }).count(), 0); assert.deepEqual(await changes(), []);
      assert(releaseHeld); releaseHeld(); releaseHeld = null; await page.waitForTimeout(100); assert.deepEqual(await changes(), []); assert.equal(requests.length, 2);
    });
    await test('same user permission change wipes evidence; sign-out disables loading', async () => {
      await ready(); await noRequest(() => page.evaluate(() => window.setFixtureProfile({ id: 'fixture-user', role: 'viewer' })));
      await page.getByText('No orders loaded.', { exact: true }).waitFor(); assert.equal(await selectOrder(1).count(), 0);
      await page.evaluate(() => window.setFixtureProfile(null)); assert(await loadButton().isDisabled()); assert.equal((await changes()).length, 0);
    });
    await test('list response after close/scope change cannot restore stale evidence or trigger callbacks', async () => {
      await reset('hold-list'); await loadButton().click(); await page.getByRole('button', { name: 'Loading orders...' }).waitFor();
      await closeButton().click(); await page.getByRole('button', { name: 'Reopen evidence' }).waitFor();
      assert(releaseHeld); releaseHeld(); releaseHeld = null; await page.waitForTimeout(100);
      await noRequest(() => page.getByRole('button', { name: 'Reopen evidence' }).click());
      await page.getByText('No orders loaded.', { exact: true }).waitFor(); assert.deepEqual(await changes(), []);
    });
    await test('invalid dates and overlong periods cannot send requests', async () => {
      await reset(); await noRequest(async () => {
        await page.getByLabel('Shipped from', { exact: true }).fill('2018-01-01'); assert(await loadButton().isDisabled());
        await page.getByLabel('Shipped from', { exact: true }).fill('2026-07-01'); assert(await loadButton().isDisabled());
        await page.getByLabel('Shipped from', { exact: true }).fill('2019-01-01'); await page.getByLabel('Shipped to', { exact: true }).fill('2035-01-01'); assert(await loadButton().isDisabled());
      });
    });
    for (const width of [1440, 390, 320]) await test('actual component screenshot, bounds and readable input values at ' + width, async () => {
      await page.setViewportSize({ width, height: width === 1440 ? 1000 : 900 }); await ready('partial');
      await refreshButton().click(); await page.getByRole('status').filter({ hasText: '1 order checked.' }).waitFor();
      await page.getByRole('row').filter({ hasText: 'MAA KIRPA' }).locator('summary').click();
      await page.screenshot({ path: path.join(output, 'order-evidence-' + width + '.png'), fullPage: true });
      const bounds = await page.evaluate(() => {
        const bad = [...document.querySelectorAll('button,input,select,h2,summary')].filter(node => !node.closest('thead')).map(node => {
          const r = node.getBoundingClientRect(); return { text: (node.textContent || node.getAttribute('aria-label') || node.type).slice(0, 80), left: r.left, right: r.right, width: r.width, height: r.height };
        }).filter(r => r.width && r.height && (r.left < -1 || r.right > innerWidth + 1));
        return { scroll: document.documentElement.scrollWidth, bad };
      });
      fs.writeFileSync(path.join(output, 'bounds-' + width + '.json'), JSON.stringify(bounds, null, 2));
      assert.deepEqual(bounds.bad, []); assert(bounds.scroll <= width + 1, 'Horizontal page overflow');
      const contrast = await page.evaluate(() => {
        const lum = value => (value.match(/[\d.]+/g) || []).slice(0, 3).map(Number).map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((a, v, i) => a + v * [.2126, .7152, .0722][i], 0);
        return [...document.querySelectorAll('input:not([type=checkbox]),select')].filter(n => !n.disabled).map(n => {
          const s = getComputedStyle(n), a = lum(s.color), b = lum(s.backgroundColor); return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
        });
      });
      assert(contrast.every(value => value >= 4.5));
    });
    await test('accepted selected close calls once and makes no request', async () => {
      await ready(); const count = requests.length; await dialog(true, () => closeButton().click());
      await page.getByRole('button', { name: 'Reopen evidence' }).waitFor(); assert.equal(await page.evaluate(() => window.fixtureClosed), 1);
      assert.equal(requests.length, count); assert.equal((await changes()).length, 0);
    });
    assert.equal(external.length, 0, 'External requests must remain blocked');
    assert.equal(errors.length, 0, 'Browser errors: ' + errors.join('; '));
    assert(allRequests.every(r => r.path === endpoint && ['list', 'refresh'].includes(r.body.action)), 'No other API actions');
  } finally {
    if (releaseHeld) releaseHeld();
    if (browser) await browser.close();
    server.closeAllConnections?.(); await new Promise(resolve => server.close(resolve));
    fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ passed: results.length, failed: failures.length, results, failures, external, errors,
      api_requests: allRequests.length, actions: [...new Set(allRequests.map(r => r.body.action))] }, null, 2));
    console.log('Closed fixture browser/server. Artifacts: ' + output);
  }
  assert.equal(failures.length, 0, failures.map(f => f.name).join('; ')); console.log(results.length + ' UI checks passed');
}
main().catch(error => { console.error(error.stack); process.exitCode = 1; });

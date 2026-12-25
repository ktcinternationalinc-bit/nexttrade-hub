// SHIPPING COSTS TO CHECK (My work) and BILLS AND COSTS (the order page), in a real browser at computer and phone size: the REAL box, the REAL
// Orders screen and the REAL route, in-memory records, no network. Every name, number and amount is invented.
// Run: PLAYWRIGHT_MODULE_PATH=<playwright> node scripts/test-shipping-costs-ui.cjs   (pictures go to SHIPPING_UI_OUTPUT or a temp folder)
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), http = require('node:http'), Module = require('node:module');
const assert = require('node:assert/strict');
const { createRequire } = Module;
const repo = path.resolve(__dirname, '..'), req = createRequire(path.join(repo, 'package.json'));
const babel = req('next/dist/compiled/babel/core');
const output = process.env.SHIPPING_UI_OUTPUT || fs.mkdtempSync(path.join(os.tmpdir(), 'shipping-costs-ui-'));
const read = name => fs.readFileSync(path.join(repo, name), 'utf8');
const fixture = require(process.env.SHIPPING_UI_DATA || path.join(repo, '__tests__/helpers/shipping-cost-fixture.js'));

// ── the route, on the in-memory records
req('sucrase/register');
const state = { data: fixture.records(), viewer: fixture.reviewer() };
const POST = fixture.route(repo, state);

// ── the browser bundle
function bundle(entries) {
  const modules = new Map(), raw = [];
  function visit(file) {
    if (modules.has(file)) return; modules.set(file, '');
    if (file.endsWith('.css')) { modules.set(file, 'module.exports={}'); return; }
    const source = read(file); raw.push(source);
    const compiled = babel.transformSync(source, { babelrc: false, configFile: false, presets: [req('next/dist/compiled/babel/preset-react')], plugins: [req('next/dist/compiled/babel/plugin-transform-modules-commonjs')] }).code;
    const dependencies = {};
    for (const m of compiled.matchAll(/require\(["']([^"']+)["']\)/g)) {
      if (!m[1].startsWith('.')) continue;
      const base = path.posix.normalize(path.posix.join(path.posix.dirname(file), m[1]));
      if (base === 'src/lib/supabase') { dependencies[m[1]] = 'fixture-auth'; continue; }
      if (base === 'src/components/CategoryPicker') { dependencies[m[1]] = 'fixture-refresh'; continue; }
      const resolved = [base, base + '.js', base + '.jsx'].find(f => fs.existsSync(path.join(repo, f)) && fs.statSync(path.join(repo, f)).isFile());
      assert(resolved, 'Missing dependency ' + base); dependencies[m[1]] = resolved; visit(resolved);
    }
    modules.set(file, 'const require=name=>load((' + JSON.stringify(dependencies) + ')[name]||name);\n' + compiled);
  }
  entries.forEach(visit);
  return { raw: raw.join('\n'), names: [...modules.keys()], script: 'const definitions={' + [...modules].map(([name, body]) => JSON.stringify(name) + ':function(module,exports){' + body + '\n}').join(',') + '};\n' + `
    const cache={}; function load(name){if(name==='react')return React;if(name==='react-dom')return ReactDOM;
      if(name==='fixture-auth')return {supabase:{auth:{getSession:async()=>({data:{session:{access_token:'local-fixture-only'}}})}}};
      if(name==='fixture-refresh')return {useAccountingRefresh:()=>{}};
      if(cache[name])return cache[name].exports;if(!definitions[name])throw Error('Missing browser module '+name);
      const m={exports:{}};cache[name]=m;definitions[name](m,m.exports);return m.exports;}
    window.opened=[];
    const Box=load('src/components/BillEstimateWarnings.jsx').default, Orders=load('src/components/OrderMonitorTab.jsx').default;
    function App(){
      const bills=!location.search.includes('nobills');
      const [at,setAt]=React.useState(null);const [review,setReview]=React.useState(null);
      const open=target=>window.opened.push(target);
      if(at)return React.createElement('div',null,React.createElement('button',{id:'back',onClick:()=>{setReview(at.info.shippingReview);setAt(null);}},'← Back to your work feed'),
        React.createElement('p',{id:'todo'},at.info.todo),
        React.createElement(Orders,{userProfile:{id:'manager',name:'Reviewer'},deepLink:{sub:'orders',order:at.target},onOpenBill:bills?open:null}));
      return React.createElement(Box,{userId:'manager',isSuper:location.search.includes('super'),canOpenBills:bills,shippingReview:review,onReviewHandled:()=>setReview(null),
        onOpen:(target,info)=>{window.opened.push(target);setAt({target:{id:target.id,source:target.source,release:target.release,section:target.section,part:target.part},info});}});}
    ReactDOM.createRoot(document.getElementById('app')).render(React.createElement(App));` };
}

async function start() {
  fs.mkdirSync(output, { recursive: true });
  const playwright = require(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
  const packed = bundle(['src/components/BillEstimateWarnings.jsx', 'src/components/OrderMonitorTab.jsx']);
  const tree = req('postcss').parse(read('src/app/globals.css')); tree.walkAtRules('import', r => r.remove());
  const css = (await req('postcss')([req('tailwindcss')({ content: [{ raw: packed.raw, extension: 'jsx' }], theme: { extend: {} }, plugins: [] })]).process(tree, { from: undefined })).css;
  const assets = { '/app.js': packed.script, '/style.css': css,
    '/react.js': fs.readFileSync(path.join(path.dirname(req.resolve('react/package.json')), 'umd/react.development.js')),
    '/react-dom.js': fs.readFileSync(path.join(path.dirname(req.resolve('react-dom/package.json')), 'umd/react-dom.development.js')) };
  const calls = [];
  const server = http.createServer((request, response) => {
    const url = request.url.split('?')[0];
    if (assets[url]) { response.setHeader('Content-Type', url.endsWith('.css') ? 'text/css' : 'text/javascript'); return response.end(assets[url]); }
    if (url.startsWith('/api/')) {
      let text = ''; request.on('data', c => { text += c; });
      return request.on('end', async () => {
        const body = JSON.parse(text || '{}'); calls.push({ url, body });
        const answer = url === '/api/work-feed/bill-estimate' ? await POST({ json: async () => body }) : fixture.orders(body, state);
        response.statusCode = answer.status || 200; response.setHeader('Content-Type', 'application/json'); response.end(typeof answer.json === 'function' ? JSON.stringify(await answer.json()) : JSON.stringify(answer.body));
      });
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body style="background:#000;margin:0"><main id="app" style="padding:12px;max-width:1180px;margin:0 auto"></main><script src="/react.js"></script><script src="/react-dom.js"></script><script src="/app.js"></script></body></html>');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); const origin = 'http://127.0.0.1:' + server.address().port;
  const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
  const browser = await playwright.chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || (fs.existsSync(edge) ? edge : undefined) });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } }); page.setDefaultTimeout(6000);
  const errors = [], external = [];
  page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/status of [45]|favicon/.test(m.text())) errors.push(m.text()); });
  await page.route('**/*', route => { if (!route.request().url().startsWith(origin)) { external.push(route.request().url()); return route.abort(); } return route.continue(); });
  return { page, origin, state, calls, errors, external, output, stop: async () => { await browser.close(); await new Promise(r => server.close(r)); } };
}
module.exports = { start };

async function main() {
  const t = await start(); const { page, origin, calls } = t; let passed = 0; const failures = [];
  async function test(name, fn) {
    try { await fn(); passed++; console.log('PASS ' + name); }
    catch (e) { failures.push(name); console.error('FAIL ' + name + ': ' + e.message); await page.screenshot({ path: path.join(output, 'failure-' + failures.length + '.png'), fullPage: true }).catch(() => {}); }
  }
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  const group = id => page.getByTestId('shipping-cost-group-' + id);
  const costs = () => page.getByTestId('order-costs');
  const box = () => page.getByTestId('bill-estimate-warnings');
  const see = name => page.getByRole('button', { name: 'See why: ' + name });
  const shot = name => page.screenshot({ path: path.join(output, name + '.png'), fullPage: true });
  const opened = () => page.evaluate(() => window.opened.at(-1));
  const count = async () => Number((await box().getByRole('heading').textContent()).match(/\d+$/)[0]);
  const fresh = async (search = '') => { t.state.data = fixture.records(); t.state.viewer = fixture.reviewer(); t.state.missing = null; await page.goto(origin + '/' + search); await box().waitFor(); };
  const openGroup = async id => { const head = group(id).getByRole('button').first(); if (await head.getAttribute('aria-expanded') === 'false') await head.click(); };
  // the section really is what a person sees after the click: its title is inside the window
  const inView = () => page.waitForFunction(() => { const r = document.getElementById('nt-order-costs')?.getBoundingClientRect(); return !!r && r.top >= -2 && r.top < innerHeight / 2; });
  try {
    for (const [size, width, height] of [['computer', 1280, 900], ['phone', 390, 844]]) {
      await page.setViewportSize({ width, height });
      await test(size + ': the box shows the first group open, the others as one line each, and fits', async () => {
        await fresh();
        assert.equal(await count(), 12);
        assert.deepEqual(await Promise.all(['unchecked', 'charged', 'typed', 'missing', 'name'].map(g => group(g).getByRole('button').first().getAttribute('aria-expanded'))), ['true', 'false', 'false', 'false', 'false']);
        assert.equal(await page.getByTestId('shipping-cost-line').count(), 3);
        assert(await fits()); await shot(size + '-box');
        for (const g of ['charged', 'typed', 'missing', 'name']) await openGroup(g);
        await group('charged').getByRole('button', { name: '▸ 1 more' }).click();
        assert.equal(await page.getByTestId('shipping-cost-line').count(), 11);
        assert(await fits()); await shot(size + '-box-open');
      });
      await test(size + ': the click lands on the bills of that order, and the button opens exactly that bill', async () => {
        await fresh(); await see('Shipping of 1002-9101 + 1002-9102').click();
        assert.deepEqual(await opened(), { kind: 'order', id: 9102, source: fixture.SOURCE, release: '1002-9102', section: 'bills', part: 'freight' }); // of the two, the order with the wrong number
        await inView(); assert(await fits(), 'the order page is wider than the screen');
        await costs().getByText('On the bill the extra $25.00 is “Amend fee”.').waitFor();
        await shot(size + '-order');
        assert.equal(await costs().getByText(/in the warehouse ↗/).count(), 0); // the typed number is only a note: nobody is sent to change it
        await costs().getByText(/The typed number is only a note/).first().waitFor();
        await costs().getByRole('button', { name: /Open bill OX-501/ }).click();
        // its release number is typed on the bill itself, so the bill opens and not its checking window
        const sent = await opened(); assert.match(sent.note, /^Press Edit, type 1002-9101, 1002-9102 at “Release #” and press Save\./); // the step goes along: Bills says it above the bill (AKE)
        assert.deepEqual({ ...sent, note: '' }, { id: 'b-OX-501-1000', bill_number: 'OX-501', title: 'Oceanex Logistics Inc.', from: 'order 1002-9102', note: '' });
        await costs().getByText('Press Edit, type 1002-9101, 1002-9102 at “Release #” and press Save.', { exact: false }).waitFor();
        assert.equal(await page.getByText('Bills on this release').count(), 0); // the older list never stands beside the new one
      });
    }
    await test('between a phone and a computer: every width fits, and the release keeps its place', async () => {
      for (const width of [320, 768, 1024, 1279]) {
        await page.setViewportSize({ width, height: 900 }); await fresh(); await openGroup('typed'); assert(await fits(), width + ': the box');
        const release = await page.getByTestId('shipping-cost-line').first().locator('span').first().boundingBox(); assert(release.width > 200, width + ': release column ' + release.width);
        if (width === 1024) await shot('middle-box');
        await see('Shipping of 1002-9101 + 1002-9102').click(); await inView(); assert(await fits(), width + ': the order'); if (width === 1024) await shot('middle-order');
      }
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    await test('leaving a line needs a reason, is saved once for both orders, and the way back says it is done', async () => {
      await fresh(); await see('Shipping of 1002-9101 + 1002-9102').click(); await inView();
      const lane = page.getByTestId('order-cost-freight');
      await lane.getByRole('button', { name: 'Leave it as it is…' }).click();
      const save = lane.getByRole('button', { name: 'Save' });
      assert(await save.isDisabled()); await lane.getByLabel('Why it stays as it is').fill('ok'); assert(await save.isDisabled());
      await lane.getByLabel('Why it stays as it is').fill('Agreed by phone'); await save.click();
      await costs().getByText('Saved. Shipping is off the list in My work.').waitFor();
      await lane.getByText(/Left as it is: Agreed by phone/).waitFor();
      assert.equal(await lane.getByRole('button', { name: 'Leave it as it is…' }).count(), 0);
      assert.equal(calls.filter(c => c.body.action === 'mark_seen').length, 1);
      assert.equal(t.state.data.bill_estimate_reviews.length, 2);
      await page.locator('#back').click();
      await page.getByText('Release 1002-9101 + 1002-9102 · Shipping is done. It is no longer on the list.').waitFor();
      assert.equal(await count(), 10);
    });
    await test('back without doing anything: the same line is there again, marked', async () => {
      await fresh(); await openGroup('charged'); await see('Trucking of 1002-9101').click(); await inView(); await page.locator('#back').click();
      const row = page.getByTestId('shipping-cost-line').filter({ hasText: 'Trucking · ROADONE' }).first();
      await page.waitForFunction(() => document.activeElement?.dataset.testid === 'shipping-cost-line');
      assert(await row.isVisible()); assert.match(await page.evaluate(() => document.activeElement.textContent), /1002-9101.*Trucking/);
    });
    await test('an order without a bill never leads to an unrelated bill: it says whom to ask', async () => {
      await fresh(); await openGroup('missing'); await see('Shipping of 1002-9109').click(); await inView();
      await costs().getByText('Ask NORTHSEA for the bill').waitFor();
      assert.equal(await costs().getByRole('button', { name: /Open bill/ }).count(), 0); await shot('no-bill');
    });
    await test('one bill for shipping and trucking is one block, and the other bills of an order open too', async () => {
      await fresh(); await see('Shipping and trucking of 1002-9111').click(); await inView();
      assert.equal(await costs().locator('[data-testid^=order-cost-]').count(), 1); await shot('one-bill-both');
      await costs().getByRole('button', { name: /Open bill OX-505/ }).click(); assert.equal((await opened()).section, 'bill_validate'); // it can be checked right away
      await fresh(); await openGroup('charged'); await see('Trucking of 1002-9101').click(); await inView();
      await costs().getByRole('button', { name: 'GD-1' }).click(); assert.equal((await opened()).id, 'b-GD-1-8000'); await shot('other-bills');
    });
    await test('a checked bill without its file: the order says so and opens the bill where it is added, also after the line was left', async () => {
      await fresh(); const ox = t.state.data.vendor_bills.find(b => b.bill_number === 'OX-504'); ox.attachment_path = null; await page.reload(); await box().waitFor();
      await openGroup('charged'); await group('charged').getByRole('button', { name: '1 more' }).click(); await see('Shipping of 1002-9105').click(); await inView(); await costs().getByText('The file of the bill is missing.', { exact: false }).waitFor();
      await costs().getByText('At “Bill file” press “＋ Attach the bill”', { exact: false }).waitFor(); await shot('no-file');
      await costs().getByRole('button', { name: /Open bill OX-504/ }).click(); assert.deepEqual(await opened(), { id: ox.id, bill_number: 'OX-504', title: ox.vendor_name, from: 'order 1002-9105', note: 'At “Bill file” press “＋ Attach the bill”: without the file the order cannot become final.' });
      await page.getByRole('button', { name: 'Leave it as it is' }).first().click(); await page.getByLabel('Why it stays as it is').fill('Agreed by phone'); await page.getByRole('button', { name: 'Save', exact: true }).click();
      await costs().getByText('Left as it is:', { exact: false }).waitFor(); assert.equal(await costs().getByRole('button', { name: /Open bill OX-504/ }).count(), 1); await shot('no-file-left');
    });
    await test('without the right to open bills: the reason is said, and there is no bill button', async () => {
      await fresh('?nobills'); t.state.viewer['bills.view'] = false; await page.reload(); await box().waitFor();
      await see('Shipping of 1002-9103').click(); await inView();
      await costs().getByText('You need access to Bills to see it.', { exact: false }).waitFor();
      assert.equal(await costs().getByRole('button', { name: /Open bill|GD-1/ }).count(), 0); assert.equal(await costs().getByText('3,700').count(), 0); await shot('no-bill-access');
    });
    await test('when the amounts cannot be read the page says so and can try again', async () => {
      await fresh(); t.state.missing = 'vendor_bills'; await see('Shipping of 1002-9103').click();
      const again = page.getByRole('button', { name: 'Try again' }); await again.waitFor(); t.state.missing = null; await again.click(); await inView();
    });
  } finally { await t.stop(); }
  await test('no browser error and no request outside', async () => { assert.deepEqual(t.errors, []); assert.deepEqual(t.external, []); });
  console.log(passed + ' passed; ' + failures.length + ' failed. Pictures: ' + output); process.exitCode = failures.length ? 1 : 0;
}
if (require.main === module) main().catch(e => { console.error(e); process.exitCode = 1; });

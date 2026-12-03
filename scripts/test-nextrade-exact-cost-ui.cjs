// Actual match panel, helper and CSS; synthetic requests only on an ephemeral loopback server.
// BillDocViewer is a transparent fixture: authenticated document fetching is not part of this test.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), http = require('node:http');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '..'), req = createRequire(path.join(root, 'package.json'));
const { transform } = req('sucrase');
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'nt-exact-cost-ui-'));
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const compile = file => transform(read(file), { transforms: ['jsx', 'imports'], production: false }).code;
const css = read('src/components/NextradeCostMatchPanel.module.css');
const classes = Object.fromEntries([...css.matchAll(/\.([a-zA-Z][\w-]*)/g)].map(m => [m[1], m[1]]));
const modules = [
  ['../lib/profitability', 'src/lib/profitability.js'],
  ['../lib/nextrade-exact-cost', 'src/lib/nextrade-exact-cost.js'],
  ['./Panel', 'src/components/NextradeCostMatchPanel.jsx'],
];
const sharedReason = 'Bill 14353 line is also used by a KTC order - shared KTC/NexTrade supplier line needs review before it can cost this order.';
const disputedReason = 'A matched bill line can no longer be used: This bill is disputed. Remove or change the match on Match costs.';
function order(id, reason, hidden = false) {
  return { invoice_id: id, invoice_number: id, release: '1001-1581', origin: 'CANADA', customer: 'Synthetic Customer',
    invoice_date: '2026-06-10', currency: 'USD', evidence: true, lines: [{ position: 1, product_code: 'ARPC', description: 'ARPC',
      status: reason ? 'blocked' : 'matched', quantity_status: 'matched', quantity: 6000, matched_quantity: 6000, unit: 'lb',
      cost_cents: reason ? null : 60000, cost_blocked_reason: reason,
      matches: [{ id: id + ':match', bill_number: hidden ? null : '14353', vendor: hidden ? null : 'Synthetic supplier',
        bill_date: '2026-06-08', description: hidden ? null : 'Cambridge PVC (LBS)', quantity: 6000, unit: 'lb',
        cents: reason ? null : 60000, hidden, attachment_path: hidden ? null : 'fixture-bill.pdf' }] }] };
}
let data = { installed: true, can_manage: true, orders: [order('SHARED-ORDER', sharedReason), order('DISPUTED-ORDER', disputedReason),
  order('HIDDEN-ORDER', 'Bill evidence is unavailable.', true), order('USABLE-ORDER', null)], candidates: [] };
let mode = 'list'; const requests = [], errors = [], checks = [];
const script = `const modules={};function define(n,f){const m={exports:{}};f(require,m,m.exports);modules[n]=m.exports;}
function require(n){if(n==='react')return React;if(n==='lucide-react')return LucideReact;
if(n.endsWith('.module.css'))return {default:${JSON.stringify(classes)},__esModule:true};
if(n==='./profitability')return modules['../lib/profitability'];
if(n==='./BillDocViewer')return {default:({bill})=>React.createElement('p',{'data-testid':'fixture-document'},bill.attachment_path),__esModule:true};
if(modules[n])return modules[n];throw Error('Unexpected import '+n);}
${modules.map(([key, file]) => `define(${JSON.stringify(key)},function(require,module,exports){${compile(file)}});`).join('\n')}
window.saved=0;window.renderPanel=(manage=true)=>ReactDOM.render(React.createElement(modules['./Panel'].default,{from:'2026-06-01',to:'2026-06-30',
scopeKey:'fixture',active:true,canManage:manage,onSaved:()=>window.saved++,request:async payload=>{const r=await fetch('/fixture',{method:'POST',body:JSON.stringify(payload)});
const result=await r.json();if(!r.ok)throw Error(result.error);return result;}}),document.getElementById('app'));window.renderPanel();`;
const assets = { '/app.js': script, '/style.css': css + '\n*{box-sizing:border-box}body{margin:0;font-family:Arial,sans-serif}main{padding:16px;min-width:0}@media(max-width:600px){main{padding:8px}}',
  '/react.js': fs.readFileSync(path.join(path.dirname(req.resolve('react/package.json')), 'umd/react.development.js')),
  '/react-dom.js': fs.readFileSync(path.join(path.dirname(req.resolve('react-dom/package.json')), 'umd/react-dom.development.js')),
  '/lucide.js': fs.readFileSync(path.join(path.dirname(req.resolve('lucide-react/package.json')), 'dist/umd/lucide-react.js')) };
const server = http.createServer((request, response) => {
  if (request.url === '/fixture') {
    let body = ''; request.on('data', chunk => { body += chunk; }); request.on('end', () => {
      const payload = JSON.parse(body); requests.push(payload); response.setHeader('Content-Type', 'application/json');
      if (payload.action === 'list') response.end(JSON.stringify(data));
      else { response.statusCode = mode === 'deny' ? 404 : 409; response.end(JSON.stringify({ error: mode === 'deny' ? 'Bill line or match not found.' : 'This match changed. Press Refresh.' })); }
    });
  } else if (assets[request.url]) {
    response.setHeader('Content-Type', request.url.endsWith('.css') ? 'text/css; charset=utf-8' : 'application/javascript; charset=utf-8'); response.end(assets[request.url]);
  } else if (request.url === '/') {
    response.setHeader('Content-Type', 'text/html; charset=utf-8'); response.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><main id="app"></main><script src="/react.js"></script><script>window.react=React;</script><script src="/react-dom.js"></script><script src="/lucide.js"></script><script src="/app.js"></script></body></html>');
  } else { response.statusCode = 404; response.end(); }
});
let browser;
const pass = name => { checks.push(name); console.log('PASS ' + name); };
(async () => {
  const { chromium } = process.env.PLAYWRIGHT_MODULE_PATH ? require(process.env.PLAYWRIGHT_MODULE_PATH) : req('playwright');
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : {}) });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto(origin); await page.getByText('SHARED-ORDER', { exact: true }).waitFor();
  assert.equal(await page.locator('article').count(), 3);
  assert.equal(await page.getByText('Cost needs review', { exact: true }).count(), 3);
  assert.equal(await page.getByText('USABLE-ORDER', { exact: true }).count(), 0);
  pass('default Needs attention includes shared, disputed and unavailable matches, not completed order');
  await page.getByText(sharedReason, { exact: true }).waitFor(); await page.getByText(disputedReason, { exact: true }).waitFor();
  const hidden = page.locator('article').filter({ hasText: 'HIDDEN-ORDER' });
  assert.equal(await hidden.getByRole('button', { name: 'Remove', exact: true }).count(), 0);
  assert.equal(await hidden.getByRole('button', { name: 'View bill', exact: true }).count(), 0);
  pass('blocked explanations visible; unavailable bill cannot expose document or removal');
  const disputed = page.locator('article').filter({ hasText: 'DISPUTED-ORDER' });
  await disputed.getByRole('button', { name: 'View bill', exact: true }).click();
  assert.equal(await disputed.getByTestId('fixture-document').textContent(), 'fixture-bill.pdf');
  await disputed.getByRole('button', { name: 'Hide bill', exact: true }).click();
  assert.equal(requests.length, 1); pass('authorized disputed bill remains inspectable without reloading matches');
  await page.getByRole('tab', { name: /^Matched / }).click();
  assert.equal(await page.locator('article').count(), 1); await page.getByText('USABLE-ORDER', { exact: true }).waitFor();
  assert.equal(await page.locator('.cost').textContent(), '$600.00');
  await page.getByRole('tab', { name: /^Needs attention / }).click();
  assert.equal(requests.length, 1); pass('matched filter shows only usable cost; tabs never fetch');
  await disputed.getByRole('button', { name: 'Remove', exact: true }).focus(); await page.keyboard.press('Enter');
  const reason = disputed.getByRole('textbox', { name: 'Why is this match removed' }); await reason.fill('Wrong source');
  await disputed.getByRole('button', { name: 'Remove match', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: 'This match changed' }).waitFor();
  assert.equal(await reason.inputValue(), 'Wrong source'); assert.equal(await page.evaluate(() => window.saved), 0);
  assert.equal(requests.filter(r => r.action === 'list').length, 1); pass('409 keeps removal reason, no false success and no refresh');
  mode = 'deny'; await disputed.getByRole('button', { name: 'Remove match', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: 'Bill line or match not found' }).waitFor();
  assert.equal(await reason.inputValue(), 'Wrong source'); assert.equal(await page.evaluate(() => window.saved), 0);
  await disputed.getByRole('button', { name: 'Cancel', exact: true }).click(); pass('permission denial retains draft and never announces a saved cost');
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    const bounds = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, viewport: innerWidth }));
    assert.ok(bounds.scroll <= bounds.viewport + 1, JSON.stringify(bounds));
    await page.screenshot({ path: path.join(output, `nt-exact-review-${width}.png`), fullPage: true });
    pass(`actual review panel fits ${width}px`);
  }
  await page.evaluate(() => window.renderPanel(false));
  assert.equal(await page.getByRole('button', { name: 'Remove', exact: true }).count(), 0);
  assert.equal(requests.filter(r => r.action === 'list').length, 1); pass('read-only access removes mutation controls without refetch');
  data = { ...data, orders: [order('USABLE-ORDER', null)] };
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await page.getByText('No orders need matching or cost review.', { exact: true }).waitFor();
  assert.equal(requests.filter(r => r.action === 'list').length, 2); pass('explicit Refresh rechecks current statuses');
  assert.deepEqual(errors, []); pass('no browser runtime errors');
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ checks, errors, requests, passed: checks.length }, null, 2));
  console.log(`Artifacts: ${output}`);
})().catch(error => { console.error(error); fs.writeFileSync(path.join(output, 'failure.txt'), error.stack); process.exitCode = 1; })
  .finally(async () => { await browser?.close(); await new Promise(resolve => server.close(resolve)); });

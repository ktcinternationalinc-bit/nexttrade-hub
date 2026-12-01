// Real mapping component in a disposable browser fixture; no live data or writes.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const assert = require('node:assert/strict');
const babel = require('next/dist/compiled/babel/core');
const repo = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(repo, file), 'utf8');
const compiled = babel.transformSync(read('src/components/NextradeCostMappingPanel.jsx'), {
  babelrc: false, configFile: false, presets: [require('next/dist/compiled/babel/preset-react')],
  plugins: [require('next/dist/compiled/babel/plugin-transform-modules-commonjs')],
}).code;
const css = read('src/components/NextradeCostMappingPanel.module.css');
const styles = Object.fromEntries([...css.matchAll(/\.([a-zA-Z][\w-]*)/g)].map(match => [match[1], match[1]]));
const groups = [{ id: 'seconds', display_name: 'Grade A Seconds', display_label: 'Grade A Seconds - AF2C' },
  { id: 'yards', display_name: 'Obsoletes' }];
const product = (code, unit, mapping, cost_status) => ({ product_code: code, unit, mapping, cost_status,
  line_count: 2, invoice_count: 2, description_examples: ['Original product description'] });
const data = { ok: true, can_manage: true, groups, products: [
  product('AF2C', 'lb', { group_id: 'seconds', revision: 1 }, { state: 'missing', line_count: 2, known_count: 0, reasons: ['Applicable product cost missing from existing setup'] }),
  product('AFOC', 'yd', null),
  product('KNOWN', 'lb', { group_id: 'seconds', revision: 1 }, { state: 'estimated', line_count: 2, known_count: 2,
    rates: [{ rate_per_unit: 0.25, currency: 'USD', unit: 'lb' }] }),
  product('BILL', 'lb', { group_id: 'seconds', revision: 1 }, { state: 'provisional', line_count: 2, known_count: 2 }),
] };
const script = `const module={exports:{}};const exports=module.exports;
function require(name){if(name==='react')return React;if(name==='lucide-react')return LucideReact;
if(name.endsWith('.module.css'))return ${JSON.stringify(styles)};throw Error(name);}
${compiled}
const fixture=${JSON.stringify(data)};window.calls=[];window.targets=[];
function App(){const [target,setTarget]=React.useState(null);const [manage,setManage]=React.useState(true);
const [to,setTo]=React.useState('2026-11-30');
async function request(payload){window.calls.push(payload);if(payload.action==='list')return structuredClone(fixture);
if(window.rejectSave)throw Error('Mapping changed elsewhere');const row={product_code:payload.product_code,unit:payload.unit,group_id:payload.group_id,revision:payload.revision+1};
const p=fixture.products.find(p=>p.product_code===row.product_code&&p.unit===row.unit);p.mapping=row;return {ok:true,row};}
return React.createElement(React.Fragment,null,
React.createElement('button',{onClick:()=>setManage(false)},'Read only'),
React.createElement('button',{onClick:()=>setTo('2026-12-01')},'Change date'),
target&&React.createElement('section',{'aria-label':'Exact group target'},
React.createElement('h2',null,target.groupId),React.createElement('div',null,target.productCode+' / '+target.unit),
React.createElement('button',{onClick:()=>setTarget(null)},'Back to Nextrade')),
React.createElement('div',{style:{display:target?'none':'block'}},React.createElement(module.exports.default,
{request,from:'2026-06-01',to,canManage:manage,active:!target,scopeKey:'fixture',onOpenCostGroup:t=>{window.targets.push(t);setTarget(t);}})));}
ReactDOM.createRoot(document.getElementById('app')).render(React.createElement(App));`;
const assets = { '/react.js': fs.readFileSync(path.join(path.dirname(require.resolve('react/package.json')), 'umd/react.development.js')),
  '/react-dom.js': fs.readFileSync(path.join(path.dirname(require.resolve('react-dom/package.json')), 'umd/react-dom.development.js')),
  '/lucide.js': fs.readFileSync(path.join(path.dirname(require.resolve('lucide-react/package.json')), 'dist/umd/lucide-react.js')),
  '/app.js': script, '/style.css': css + '\nbody{margin:20px;font-family:Arial,sans-serif;}' };
const server = http.createServer((request, response) => {
  const asset = assets[request.url];
  response.setHeader('Content-Type', request.url.endsWith('.js') ? 'text/javascript' : request.url.endsWith('.css') ? 'text/css' : 'text/html');
  response.end(asset || '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="app"></div><script src="/react.js"></script><script>window.react=React;</script><script src="/react-dom.js"></script><script src="/lucide.js"></script><script src="/app.js"></script>');
});
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'nextrade-cost-actions-'));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || undefined });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = []; page.on('pageerror', error => { errors.push(error.message); console.error('Browser error:', error.message); });
    const url = 'http://127.0.0.1:' + server.address().port;
    await page.goto(url);
    await page.getByText('Product cost missing', { exact: true }).waitFor();
    await page.getByText('Estimated product cost available', { exact: true }).waitFor();
    await page.getByText('USD 0.25 / lb', { exact: true }).waitFor();
    await page.getByText('Bill cost available; awaiting validation', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => calls.length), 1);
    await page.getByRole('button', { name: 'Set or review cost for AF2C (lb)', exact: true }).click();
    assert.deepEqual(await page.evaluate(() => targets[0]), { groupId: 'seconds', productCode: 'AF2C', unit: 'lb', from: '2026-06-01', to: '2026-11-30' });
    assert.equal(await page.evaluate(() => calls.length), 1, 'Opening a saved group does not save or refetch');
    await page.getByRole('button', { name: 'Back to Nextrade', exact: true }).click();
    await page.getByText('Mapping saved; refresh cost check', { exact: true }).waitFor();
    await page.getByLabel('Cost group for AFOC (yd)', { exact: true }).selectOption('yards');
    assert.equal(await page.evaluate(() => calls.length), 1, 'Selection alone never writes');
    await page.getByRole('button', { name: 'Save and set cost for AFOC (yd)', exact: true }).click();
    await page.getByRole('heading', { name: 'yards', exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(() => calls[1]), { action: 'set', from: '2026-06-01', to: '2026-11-30', product_code: 'AFOC', unit: 'yd', group_id: 'yards', revision: 0 });
    assert.equal(await page.evaluate(() => targets[1].unit), 'yd');
    await page.getByRole('button', { name: 'Back to Nextrade', exact: true }).click();
    assert.equal(await page.getByLabel('Cost group for AFOC (yd)', { exact: true }).inputValue(), 'yards');
    await page.getByRole('button', { name: 'Refresh cost mappings', exact: true }).click();
    await page.getByText('Product cost missing', { exact: true }).waitFor();
    await page.screenshot({ path: path.join(output, 'desktop.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    assert(await page.getByRole('region', { name: 'Product cost mapping table', exact: true }).evaluate(el => el.scrollWidth > el.clientWidth));
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.screenshot({ path: path.join(output, 'mobile.png'), fullPage: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(() => { window.rejectSave = true; });
    await page.getByLabel('Cost group for AF2C (lb)', { exact: true }).selectOption('yards');
    await page.getByRole('button', { name: 'Save and set cost for AF2C (lb)', exact: true }).click();
    await page.getByRole('alert').getByText('Mapping changed elsewhere').waitFor();
    assert.equal(await page.evaluate(() => targets.length), 2, 'Failed save cannot open unsaved group');
    await page.getByRole('button', { name: 'Refresh cost mappings', exact: true }).click();
    await page.getByRole('button', { name: 'Read only', exact: true }).click();
    assert(await page.getByLabel('Cost group for AF2C (lb)', { exact: true }).isDisabled());
    assert(await page.getByRole('button', { name: 'Set or review cost for AF2C (lb)', exact: true }).isEnabled());
    const before = await page.evaluate(() => calls.length);
    await page.getByRole('button', { name: 'Change date', exact: true }).click();
    assert(await page.getByRole('button', { name: 'Set or review cost for AF2C (lb)', exact: true }).isDisabled());
    assert.equal(await page.evaluate(() => calls.length), before, 'Date changes do not auto-refresh');
    assert.deepEqual(errors, []);
    console.log('PASS cost mapping browser: exact group, saved rates, pending bills, save-and-open, yards preserved, no background refresh, conflict, read-only, desktop/mobile. Screenshots: ' + output);
  } finally { if (browser) await browser.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });

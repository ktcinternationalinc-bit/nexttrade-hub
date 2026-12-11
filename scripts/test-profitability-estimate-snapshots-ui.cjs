// Real panel + report opener + order-cost component and helpers. Synthetic local API only.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), http = require('node:http'), assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const repo = path.resolve(__dirname, '..'), req = createRequire(path.join(repo, 'package.json')), babel = req('next/dist/compiled/babel/core');
const output = process.env.SNAPSHOT_UI_OUTPUT || fs.mkdtempSync(path.join(os.tmpdir(), 'estimate-snapshots-ui-'));
const panelPath = 'src/components/ProfitabilityEstimateSnapshotsPanel.jsx', reportPath = 'src/components/ProfitabilityCashFlowTab.jsx';
const endpoint = '/api/accounting/profitability-estimate-snapshots', read = f => fs.readFileSync(path.join(repo, f), 'utf8');
const clone = x => JSON.parse(JSON.stringify(x)), user = '10000000-0000-4000-8000-000000000001', billId = '20000000-0000-4000-8000-000000000001';
const snapshotId = '30000000-0000-4000-8000-000000000001', priorRequest = '40000000-0000-4000-8000-000000000001';
req('sucrase/register');
const { loadCashProfitability } = require('../src/lib/profitability-cash-source');
const { buildEstimateSnapshotDocument, estimateSnapshotPeriod } = require('../src/lib/profitability-estimate-snapshots');
const { nameKey } = require('../src/lib/profitability');
const { harness, seed, uuid } = require('./test-profitability-estimate-snapshots-server.cjs');
const documents = new Map();
function documentFixture(month = '2026-06', validated = false) {
  return clone(documents.get(month + ':' + validated));
}
async function prepareDocuments() {
  process.env.PNL_INBOUND_RECEIPT_COSTS = '';
  for (const month of ['2026-06', '2025-08']) for (const validated of [false, true]) {
    const amount = validated ? 650 : 600;
    const data = {
      accounting_invoices: [{ id: 'fixture-invoice', invoice_number: 'FIX-INV-1', accounting_customer_id: 'fixture-customer', invoice_date: month + '-15', total_amount: 1200, record_status: 'active', currency: 'USD', release_number: '1001-9000' }],
      accounting_customers: [{ id: 'fixture-customer', company_name: 'Synthetic Customer', business_tag: 'us' }],
      accounting_invoice_items: [{ id: 'fixture-line', invoice_id: 'fixture-invoice', description: 'Synthetic paper', quantity: 10000, unit_price: 0.12 }],
      pl_product_groups: [{ id: 'paper', display_name: 'Paper', active: true, created_at: '2020-01-01' }],
      pl_group_names: ['invoice', 'bill'].map(source => ({ id: source + '-name', group_id: 'paper', source, name_key: nameKey('Synthetic paper'), raw_name: 'Synthetic paper', active: true })),
      pl_name_units: [{ name_key: nameKey('Synthetic paper'), raw_name: 'Synthetic paper', unit: 'lb', keep_unit: false }],
      pl_group_costs: [{ group_id: 'paper', cost_per_lb: 0.05, commission_per_lb: 0, cost_unit: 'lb', note: 'Synthetic entered rate' }],
      pl_invoice_terms: [{ invoice_id: 'fixture-invoice', basis: 'EXW', shipping_terms: 'EXW', shipping_cost_estimate: null }],
      vendor_bills: [{ id: billId, bill_number: 'FIX-BILL-1', vendor_name: 'Synthetic Supplier', bill_date: month + '-02', total_amount: amount, record_status: 'active', bill_type: 'supplier', shipment_direction: 'inbound', release_number: '1001-9000', disputed: false, validation_status: validated ? 'validated' : 'pending', currency: 'USD' }],
      vendor_bill_lines: [{ id: 'fixture-bill-line', bill_id: billId, line_kind: 'item', description: 'Synthetic paper', qty: 10000, unit: 'lb', unit_price: amount / 10000, amount, cost_amount: amount, commission_amount: 0 }],
    };
    const db = { from(table) {
      const q = { select(columns) { q.columns = columns; return q; }, eq() { return q; }, or() { return q; }, order() { return q; },
        async range(a, b) { const rows = data[table] || []; return { data: rows.slice(a, b + 1).map(row => Object.fromEntries(q.columns.split(',').map(key => key.trim().split(':')[0]).map(key => [key, row[key] ?? null]))), count: rows.length, error: null }; },
        async maybeSingle() { return { data: { value: 'nextrade-staging' }, error: null }; } };
      return q;
    } };
    const period = estimateSnapshotPeriod({ month, today: '2026-12-03' });
    const profitability = await loadCashProfitability(db, { ...period, strict: true, reportSelections: [] });
    documents.set(month + ':' + validated, buildEstimateSnapshotDocument({ profitability, month, today: '2026-12-03' }));
  }
  const h = harness(); seed(h);
  h.tables.accounting_invoice_items.push({ ...h.tables.accounting_invoice_items[0], id: uuid('second-line'), quantity: 2000 });
  h.tables.pl_line_units.push({ invoice_item_id: uuid('second-line'), unit: 'lb' });
  h.tables.accounting_invoices[0].total_amount = 3000;
  for (const stage of ['estimate', 'bill', 'replacement', 'unmatched']) {
    if (stage === 'bill' || stage === 'replacement') {
      const amount = stage === 'bill' ? 900 : 1050, id = uuid(stage + '-bill');
      h.tables.vendor_bills = [{ id, bill_number: 'SYN-' + stage, vendor_name: 'Synthetic supplier', bill_date: '2026-06-01',
        total_amount: amount, record_status: 'active', bill_type: 'supplier', shipment_direction: 'inbound', release_number: '1002-101',
        disputed: false, validation_status: 'pending', currency: 'USD', wave_business_id: h.load('src/lib/business-of.js').US_WAVE_BUSINESS_ID }];
      h.tables.vendor_bill_lines = [{ id: uuid(stage + '-line'), bill_id: id, line_kind: 'item', description: 'Plastic film',
        qty: 3000, unit: 'lb', unit_price: amount / 3000, amount, cost_amount: amount, commission_amount: 0 }];
    }
    if (stage === 'unmatched') h.tables.pl_group_names = h.tables.pl_group_names.filter(row => row.source !== 'bill');
    documents.set(stage, (await h.post({ action: 'preview' })).document);
  }
  const correction = { invoice_item_id: uuid('line'), rate: 0.253159, unit: 'lb', updated_at: '2026-06-03T10:00:00Z', needs_cost: false };
  h.tables.pl_line_cost_corrections.push(correction);
  documents.set('saved-correction', (await h.post({ action: 'preview' })).document);
  correction.updated_at = '2026-06-04T10:00:00Z';
  Object.assign(h.state.env, { PNL_INBOUND_RECEIPT_COSTS: 'yes',
    NEXTRADE_RECEIPTS_URL: 'https://nextrade-staging.com/api/hub-feed/receipts', NEXTRADE_RECEIPTS_TOKEN: 'synthetic' });
  Object.assign(h.tables, { pnl_inbound_cost_versions: [], pnl_inbound_cost_parts: [], wc_receipt_versions: [], pnl_inbound_order_reads: [] });
  documents.set('current-correction', (await h.post({ action: 'preview' })).document);
  const item = h.tables.accounting_invoice_items.find(row => row.id === correction.invoice_item_id);
  item.description = item.wave_product_name = 'Headliner';
  h.tables.pl_line_units.find(row => row.invoice_item_id === item.id).unit = 'yd';
  Object.assign(correction, { rate: 0.61, needs_cost: true });
  documents.set('mismatched-correction', (await h.post({ action: 'preview' })).document);
}
function snapshot(month = '2026-06', payload = {}) {
  return { id: snapshotId, company_id: 'KTC', month, currency: 'USD', revision: 1, request_id: payload.request_id || priorRequest,
    actor: user, captured_at: '2026-12-03T15:00:00Z', content_hash: 'b'.repeat(64), reason: payload.reason || 'Synthetic saved reason',
    document: { ...documentFixture(month), capture_context: { read_started_at: '2026-12-03T14:59:59Z', read_finished_at: '2026-12-03T15:00:00Z',
      build: { server_version: 'pnl-estimate-snapshots-v1', commit_sha: 'c'.repeat(40) } } } };
}
function bundle() {
  const modules = new Map(), css = [];
  const stubs = new Set(['ProfitabilityCategoryEditor', 'ProfitabilityNexttradeCosts', 'ProfitabilitySalesSelection', 'InboundCostMappingsPanel', 'NextradeReportCostsPanel']);
  function visit(file) {
    if (modules.has(file)) return; modules.set(file, '');
    if (stubs.has(path.basename(file, '.jsx'))) { modules.set(file, 'exports.__esModule=true;exports.default=()=>null;'); return; }
    if (/ProfitabilityExpenseSelection.jsx$/.test(file)) { modules.set(file, 'exports.__esModule=true;exports.default=()=>null;exports.reviewSourceAmounts=()=>({});exports.reviewTreatment=()=>"";'); return; }
    if (/InvoicePeek.jsx$/.test(file)) { modules.set(file, 'exports.__esModule=true;exports.default=p=>React.createElement("div",null,"Invoice fixture "+p.invoiceId);'); return; }
    if (/BillPeek.jsx$/.test(file)) { modules.set(file, 'exports.__esModule=true;exports.default=()=>null;'); return; }
    if (file.endsWith('.module.css')) {
      const body = read(file), prefix = path.basename(file).replace(/\W/g, '_');
      const names = Object.fromEntries([...body.matchAll(/\.([a-zA-Z][\w-]*)/g)].map(m => [m[1], prefix + '_' + m[1]]));
      css.push(body.replace(/\.([a-zA-Z][\w-]*)/g, (_, name) => '.' + names[name])); modules.set(file, 'module.exports=' + JSON.stringify(names)); return;
    }
    const code = babel.transformSync(read(file), { babelrc: false, configFile: false, presets: [req('next/dist/compiled/babel/preset-react')], plugins: [req('next/dist/compiled/babel/plugin-transform-modules-commonjs')] }).code;
    const deps = {};
    for (const m of code.matchAll(/require\(["']([^"']+)["']\)/g)) {
      if (!m[1].startsWith('.')) continue;
      const base = path.posix.normalize(path.posix.join(path.posix.dirname(file), m[1]));
      if (base === 'src/lib/supabase') { deps[m[1]] = 'fixture-auth'; continue; }
      const found = [base, base + '.js', base + '.jsx'].find(f => fs.existsSync(path.join(repo, f))); assert(found, base); deps[m[1]] = found; visit(found);
    }
    modules.set(file, 'const require=n=>load((' + JSON.stringify(deps) + ')[n]||n);\n' + code);
  }
  visit(panelPath); visit(reportPath);
  return { css: css.join('\n'), script: 'const defs={' + [...modules].map(([f, c]) => JSON.stringify(f) + ':function(module,exports){' + c + '\n}').join(',') + '};\n' + `
    const cache={};function load(n){if(n==='react')return React;if(n==='react-dom')return ReactDOM;if(n==='lucide-react')return LucideReact;
      if(n==='fixture-auth')return {supabase:{auth:{getSession:async()=>({data:{session:{access_token:'fixture-token'}}})}}};
      if(cache[n])return cache[n].exports;if(!defs[n])throw Error('Missing module '+n);const m={exports:{}};cache[n]=m;defs[n](m,m.exports);return m.exports;}
    window.links=[];window.changes=0;window.addEventListener('nt-ktc-expenses-changed',()=>window.changes++);
    function App(){const [active,setActive]=React.useState(true),[profile,setProfile]=React.useState({id:'${user}',role:'super_admin'}),[open,setOpen]=React.useState(true),[mounted,setMounted]=React.useState(true),[perms,setPerms]=React.useState({});
      window.setActive=setActive;window.setProfile=setProfile;window.reopen=()=>setOpen(true);window.setMounted=setMounted;window.setPerms=setPerms;
      const host=location.search.includes('host');if(!mounted)return React.createElement('p',null,'Another accounting section');
      return host?React.createElement(load('${reportPath}').default,{userProfile:profile,modulePerms:perms,isActive:active,onOpenBill:b=>window.links.push(b)})
        :React.createElement(React.Fragment,null,React.createElement('button',{onClick:()=>setOpen(true)},'Reopen snapshots'),React.createElement(load('${panelPath}').default,{
          userProfile:profile,month:'2026-06',active:active&&open,onClose:()=>setOpen(false),onOpen:r=>window.links.push(r)}));}
    ReactDOM.createRoot(document.getElementById('app')).render(React.createElement(App));` };
}
async function main() {
  fs.mkdirSync(output, { recursive: true }); console.log('Artifacts: ' + output);
  await prepareDocuments();
  const playwright = process.env.PLAYWRIGHT_MODULE_PATH ? require(process.env.PLAYWRIGHT_MODULE_PATH) : req('playwright');
  const packed = bundle(), tree = req('postcss').parse(read('src/app/globals.css')); tree.walkAtRules('import', r => r.remove());
  const globalCss = (await req('postcss')([req('tailwindcss')({ content: [{ raw: read(panelPath) + read(reportPath), extension: 'jsx' }], theme: { extend: {} }, plugins: [] })]).process(tree, { from: undefined })).css;
  const assets = { '/app.js': packed.script, '/style.css': globalCss + '\n' + packed.css,
    '/react.js': fs.readFileSync(path.join(path.dirname(req.resolve('react/package.json')), 'umd/react.development.js')),
    '/react-dom.js': fs.readFileSync(path.join(path.dirname(req.resolve('react-dom/package.json')), 'umd/react-dom.development.js')),
    '/lucide.js': fs.readFileSync(path.join(path.dirname(req.resolve('lucide-react/package.json')), 'dist/umd/lucide-react.js')) };
  const server = http.createServer((request, response) => { if (assets[request.url]) { response.setHeader('Content-Type', request.url.endsWith('.css') ? 'text/css' : 'text/javascript'); return response.end(assets[request.url]); }
    response.setHeader('Content-Type', 'text/html; charset=utf-8'); response.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><main id="app"></main><script src="/react.js"></script><script>window.react=React;</script><script src="/react-dom.js"></script><script src="/lucide.js"></script><script src="/app.js"></script></body></html>'); });
  let browser, release; const requests = [], errors = [], external = [], passed = [], failed = [];
  try {
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const origin = 'http://127.0.0.1:' + server.address().port;
    browser = await playwright.chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } }); page.setDefaultTimeout(6000); page.on('pageerror', e => errors.push(e.message));
    let mode = 'ok', validated = false, savedRows = [], committed = new Map(), customDoc = null;
    await page.route('**/*', async route => {
      const r = route.request(), url = new URL(r.url()); if (url.origin !== origin) { external.push(r.url()); return route.abort('blockedbyclient'); }
      if (!url.pathname.startsWith('/api/')) return route.continue();
      const body = r.postDataJSON(); requests.push({ path: url.pathname, body });
      if (url.pathname !== endpoint) return route.fulfill({ status: 500, json: { ok: false, error: 'Unexpected API request' } });
      const scope = { ok: true, company_id: 'KTC', month: body.month, currency: 'USD' };
      if (mode === 'denied') return route.fulfill({ status: 403, json: { ok: false, scope_invalidated: true, error: 'Access could not be verified.' } });
      if (mode === 'missing') return route.fulfill({ status: 503, json: { ok: false, setup_needed: true } });
      if (mode === 'unavailable') return route.fulfill({ status: 503, json: { ok: false, scope_invalidated: false, error: 'Current source evidence is unavailable.' } });
      if (body.action === 'list') return route.fulfill({ json: { ...scope, snapshots: savedRows, latest_revision: savedRows.length } });
      if (body.action === 'detail') return route.fulfill({ json: { ...scope, snapshot: savedRows.find(s => s.id === body.id) } });
      if (body.action === 'preview') {
        if (mode === 'hold_preview') await new Promise(resolve => { release = resolve; });
        return route.fulfill({ json: { ...scope, document: customDoc || documentFixture(body.month, validated), preview_hash: 'a'.repeat(64), expected_revision: savedRows.length,
          read_interval: { started_at: '2026-12-03T15:00:00Z', finished_at: '2026-12-03T15:00:01Z', consistency: 'double_read_equal', atomic: false } } });
      }
      if (body.action === 'outcome') return route.fulfill({ json: { ...scope, status: committed.has(body.request_id) ? 'committed' : 'not_found', absence_confirmed: false, snapshot: committed.get(body.request_id) || null } });
      if (body.action === 'capture') {
        if (mode === 'invalid_reason') return route.fulfill({ status: 400, json: { ok: false, code: 'invalid_request', error: 'Provide a valid KTC/USD monthly snapshot request.', scope_invalidated: true, outcome_unknown: false } });
        if (mode === 'conflict') return route.fulfill({ status: 409, json: { ok: false, code: 'revision_conflict', error: 'Revision changed. Preview again.', outcome_unknown: false } });
        if (mode === 'never_arrived') { mode = 'ok'; return route.abort('failed'); }
        if (mode === 'hold') await new Promise(resolve => { release = resolve; });
        const replayed = committed.has(body.request_id), s = committed.get(body.request_id) || snapshot(body.month, body);
        if (!replayed) { committed.set(body.request_id, s); savedRows.push(s); }
        if (mode === 'response_lost') { mode = 'ok'; return route.abort('failed'); }
        if (mode === 'malformed') return route.fulfill({ json: { ...scope, snapshot: null } });
        return route.fulfill({ json: { ...scope, snapshot: s, replayed } });
      }
      return route.fulfill({ status: 400, json: { ok: false, error: 'Unexpected action' } });
    });
    async function test(name, fn) { try { await fn(); passed.push(name); console.log('PASS ' + name); } catch (e) { failed.push({ name, error: e.stack }); console.error('FAIL ' + name + ': ' + e.message); await page.screenshot({ path: path.join(output, 'failure-' + failed.length + '.png'), fullPage: true }); } }
    const p = () => page.getByRole('region', { name: 'Profitability snapshots', exact: true });
    const button = name => p().getByRole('button', { name, exact: true });
    const captureCalls = () => requests.filter(r => r.body.action === 'capture');
    const reset = async host => { mode = 'ok'; validated = false; savedRows = []; committed = new Map(); customDoc = null; requests.length = 0; await page.evaluate(() => sessionStorage.clear()).catch(() => {}); await page.goto(origin + (host ? '/?host' : '/')); await page.waitForTimeout(100); };
    const preview = async () => { await button('Preview current values').click(); await p().getByRole('region', { name: 'Unsaved current-as-of preview' }).waitFor(); };
    const draft = async () => { await preview(); await p().getByLabel('Reason for snapshot').fill('Synthetic June cost review'); };
    const confirmSave = async () => { page.once('dialog', d => d.accept()); await button('Save snapshot').click(); };
    const loadSaved = async () => { savedRows = [snapshot()]; await button('Load history').click(); await p().getByLabel('Saved snapshot').selectOption(snapshotId); await button('Load snapshot').click(); await p().getByRole('region', { name: 'Saved snapshot detail' }).waitFor(); };
    const noFetch = async fn => { const count = requests.length; await fn(); await page.waitForTimeout(80); assert.equal(requests.length, count); };
    const storage = () => page.evaluate(() => Object.entries(sessionStorage).filter(([k]) => k.startsWith('ktc-profitability-snapshot-intent:v1:')).map(([key, value]) => ({ key, value: JSON.parse(value) })));
    const hostDraft = async () => { await reset(true); await page.getByRole('button', { name: 'Profitability snapshots', exact: true }).click(); await p().getByLabel('Snapshot month').fill('2026-06'); await draft(); };
    await reset();
    await test('mount and month changes never fetch or save; KTC/USD scope is explicit', async () => { assert.equal(requests.length, 0); assert.match(await p().innerText(), /KTC \/ USD \/ One month/); await noFetch(async () => { await p().getByLabel('Snapshot month').fill('2025-08'); }); });
    await test('explicit preview reads one scoped month and historical coverage warning', async () => { await preview(); assert.equal(requests.length, 1); assert.equal(requests[0].body.month, '2025-08'); assert.equal(requests[0].body.company_id, 'KTC'); assert.equal(requests[0].body.currency, 'USD'); assert.match(await p().innerText(), /Historical KTC cost coverage is unverified/); assert.match(await p().innerText(), /Original estimate unavailable/); });
    await test('cost evidence and reconstructed baseline both have customer/source drilldown', async () => {
      await p().locator('summary').filter({ hasText: /^Order costs and source records$/ }).click(); assert.match(await p().innerText(), /Synthetic Customer/);
      assert.match(await p().innerText(), /Bill amount - awaiting validation/);
      await p().getByRole('button', { name: 'Bill FIX-BILL-1', exact: true }).first().click(); assert.equal((await page.evaluate(() => window.links))[0].bill_id, billId);
      await p().locator('summary').filter({ hasText: 'Configured costs in this document without Hub bills' }).click();
      const baseline = p().locator('details').filter({ has: page.locator('summary').filter({ hasText: 'Configured costs in this document without Hub bills' }) }).last();
      assert.match(await baseline.innerText(), /Synthetic Customer/); assert.ok(await baseline.getByRole('button', { name: /Invoice/ }).count());
      await baseline.locator('summary').filter({ hasText: 'Cost basis and configured values' }).first().click();
      assert.match(await baseline.innerText(), /Configured group cost rate/); assert.match(await baseline.innerText(), /0.05/); assert.match(await baseline.innerText(), /Synthetic entered rate/);
    });
    await test('visible cost breakdown distinguishes reconstructed estimate from unavailable original history', async () => {
      await reset(); await preview();
      const row = p().getByRole('region', { name: 'Configured estimate cost breakdown' }).getByRole('row').filter({ hasText: 'Product cost' });
      assert.match(await row.innerText(), /\$500.00/); assert.match(await row.innerText(), /\$600.00/); assert.match(await row.innerText(), /\$100.00/);
      assert.match(await p().innerText(), /No contemporaneous estimate was recorded/);
      await p().locator('summary').filter({ hasText: /^Compare cost components by invoice line$/ }).click();
      const line = p().getByRole('region', { name: 'Configured invoice-line comparison' }).getByRole('row').filter({ hasText: 'Product cost' });
      assert.match(await line.innerText(), /Invoice line: fixture-line/); assert.match(await line.innerText(), /awaiting validation/);
      assert.equal(captureCalls().length, 0);
    });
    await test('actual-route multi-line documents compare replaced bills once and retain both source links', async () => {
      await reset(); const saved = snapshot(); saved.document = clone(documents.get('bill')); savedRows = [saved];
      await button('Load history').click(); await p().getByLabel('Saved snapshot').selectOption(snapshotId); await button('Load snapshot').click();
      customDoc = clone(documents.get('replacement')); await button('Compare current').click();
      const totals = p().getByRole('region', { name: 'Saved cost component totals' }).getByRole('row').filter({ hasText: 'Product cost' }); await totals.waitFor();
      assert.match(await totals.innerText(), /\$900.00/); assert.match(await totals.innerText(), /\$1,050.00/); assert.match(await totals.innerText(), /\$150.00/);
      assert.match(await totals.innerText(), /2 invoice-line components/);
      const rows = p().getByRole('region', { name: 'Order component comparison' }).getByRole('row').filter({ hasText: 'Product cost' });
      assert.equal(await rows.count(), 2);
      await rows.first().getByRole('button', { name: 'Bill SYN-bill', exact: true }).click();
      await rows.first().getByRole('button', { name: 'Bill SYN-replacement', exact: true }).click();
      assert.deepEqual((await page.evaluate(() => window.links)).map(row => row.bill_id), [uuid('bill-bill'), uuid('replacement-bill')]);
      assert.equal(captureCalls().length, 0); assert.deepEqual(savedRows[0].document, documents.get('bill'));
    });
    await test('manual comparison refresh after unmatch returns configured costs and retains saved bill detail', async () => {
      customDoc = clone(documents.get('unmatched')); const reads = requests.length;
      await page.evaluate(() => window.dispatchEvent(new Event('nt-ktc-expenses-changed')));
      await p().getByRole('status').filter({ hasText: 'Current comparison is stale' }).waitFor(); assert.equal(requests.length, reads);
      await button('Compare current').click();
      const totals = p().getByRole('region', { name: 'Saved cost component totals' }).getByRole('row').filter({ hasText: 'Product cost' });
      await page.waitForFunction(() => document.querySelector('[aria-label="Saved cost component totals"]').textContent.includes('$750.00'));
      assert.match(await totals.innerText(), /\$900.00/); assert.match(await totals.innerText(), /\$750.00/); assert.match(await totals.innerText(), /-\$150.00/);
      const rows = p().getByRole('region', { name: 'Order component comparison' }).getByRole('row').filter({ hasText: 'Product cost' });
      assert.equal(await rows.getByRole('button', { name: 'Bill SYN-bill', exact: true }).count(), 2);
      assert.equal(await rows.getByRole('button', { name: 'Bill SYN-replacement', exact: true }).count(), 0);
      assert.match(await rows.first().innerText(), /Estimated \/ entered cost/); assert.equal(captureCalls().length, 0);
    });
    await test('baseline dates use recorded read times, never invoice month or a fresh detail-load clock', async () => {
      await reset(); await preview();
      assert.equal(await p().getByRole('region', { name: 'Unsaved current-as-of preview' }).locator('time').getAttribute('datetime'), '2026-12-03T15:00:01Z');
      await loadSaved(); await button('Compare current').click();
      const current = p().getByRole('region', { name: 'Current comparison evidence' }); await current.waitFor();
      assert.equal(await p().getByRole('region', { name: 'Saved current-as-of values' }).locator('time').getAttribute('datetime'), '2026-12-03T15:00:00Z');
      assert.equal(await current.locator('time').getAttribute('datetime'), '2026-12-03T15:00:01Z');
      assert.match(await current.innerText(), /Original estimate date: Not recorded/); assert.equal(captureCalls().length, 0);
    });
    await test('equal-dollar comparisons display both correction timestamps and inbound fallback reasons', async () => {
      await reset(); const saved = snapshot(); saved.document = clone(documents.get('saved-correction')); savedRows = [saved];
      await button('Load history').click(); await p().getByLabel('Saved snapshot').selectOption(snapshotId); await button('Load snapshot').click();
      customDoc = clone(documents.get('current-correction')); await button('Compare current').click();
      const region = p().getByRole('region', { name: 'Order component comparison' });
      const corrected = region.getByRole('row').filter({ hasText: 'Applied correction' });
      const cells = corrected.getByRole('cell');
      assert.match(await cells.nth(0).innerText(), /0\.253159 per lb.*Updated 2026-06-03T10:00:00Z/);
      assert.match(await cells.nth(1).innerText(), /0\.253159 per lb.*Updated 2026-06-04T10:00:00Z/);
      assert.match(await cells.nth(2).innerText(), /\$0\.00\s+Evidence changed/);
      const inbound = region.getByRole('row').filter({ hasText: 'Default 2¢/lb' }).first().getByRole('cell');
      assert.match(await inbound.nth(0).innerText(), /actual receipt costs were not read/);
      assert.match(await inbound.nth(1).innerText(), /warehouse order for this release was not found/);
      assert.match(await inbound.nth(2).innerText(), /\$0\.00\s+Evidence changed/);
    });
    await test('a documented pound correction on a yard line is visibly unapplied in detail and comparison', async () => {
      await reset(); const saved = snapshot(); saved.document = clone(documents.get('mismatched-correction')); savedRows = [saved];
      await button('Load history').click(); await p().getByLabel('Saved snapshot').selectOption(snapshotId); await button('Load snapshot').click();
      const detail = p().getByRole('region', { name: 'Saved current-as-of values' });
      await detail.locator('summary').filter({ hasText: /^Order costs and source records$/ }).click();
      const evidence = /Documented correction \(unapplied\): \$0\.61 per lb.*Updated 2026-06-04T10:00:00Z.*Marked as needing cost.*Effective cost: Unknown per yd/;
      assert.match(await detail.innerText(), evidence);
      customDoc = clone(saved.document); await button('Compare current').click();
      const row = p().getByRole('region', { name: 'Order component comparison' }).getByRole('row').filter({ hasText: 'Documented correction (unapplied)' });
      for (const index of [0, 1]) {
        const body = await row.getByRole('cell').nth(index).innerText();
        assert.match(body, evidence); assert.match(body, /Missing cost/); assert.doesNotMatch(body, /Applied correction:/i);
      }
    });
    await test('reason and explicit confirmation required; capture payload not browser financial document', async () => {
      await reset(); await preview(); assert.equal(await button('Save snapshot').isDisabled(), true); await p().getByLabel('Reason for snapshot').fill('Synthetic June cost review');
      page.once('dialog', d => d.dismiss()); await button('Save snapshot').click(); assert.equal(captureCalls().length, 0);
      await confirmSave(); await p().getByRole('status').filter({ hasText: 'Snapshot saved:' }).waitFor();
      const b = captureCalls()[0].body; assert.match(b.request_id, /^[a-f\d-]{36}$/); assert.equal(b.preview_hash, 'a'.repeat(64)); assert.equal(b.expected_revision, 0); assert.equal(b.reason, 'Synthetic June cost review'); assert.equal(b.document, undefined);
      assert.match(await p().innerText(), /First saved snapshot/); assert.match(await p().innerText(), /Capture build: pnl-estimate-snapshots-v1/); assert.equal(committed.size, 1);
    });
    await test('multiline, tab and control-character reasons disable Save and preserve entered text', async () => {
      await reset(); await preview();
      for (const text of ['First line\nSecond line', 'First\tSecond', 'First\u007fSecond']) {
        await p().getByLabel('Reason for snapshot').fill(text); assert.equal(await button('Save snapshot').isDisabled(), true);
        assert.equal(await p().getByLabel('Reason for snapshot').inputValue(), text); assert.match(await p().getByRole('alert').innerText(), /single-line reason/);
      }
      assert.equal(captureCalls().length, 0); assert.deepEqual(await storage(), []);
      await p().getByLabel('Reason for snapshot').fill('Corrected one-line reason'); assert.equal(await button('Save snapshot').isDisabled(), false);
    });
    await test('definite pre-auth validation rejection preserves draft reason rather than treating it as lost access', async () => {
      await reset(); await draft(); mode = 'invalid_reason'; await confirmSave(); await p().getByRole('alert').waitFor();
      assert.equal(await p().getByLabel('Reason for snapshot').inputValue(), 'Synthetic June cost review'); assert.equal(await p().getByLabel('Reason for snapshot').isDisabled(), false);
      assert.equal(await button('Check save outcome').count(), 0); assert.deepEqual(await storage(), []); assert.doesNotMatch(await p().innerText(), /Reopen after access/);
      mode = 'ok'; await p().getByLabel('Reason for snapshot').fill('Corrected review reason'); await confirmSave(); await p().getByRole('status').filter({ hasText: 'Snapshot saved:' }).waitFor(); assert.equal(committed.size, 1);
    });
    await test('history selection local; detail and compare are explicit read-only actions', async () => {
      await reset(); savedRows = [snapshot()]; await button('Load history').click(); await noFetch(() => p().getByLabel('Saved snapshot').selectOption(snapshotId));
      await button('Load snapshot').click(); await p().getByRole('region', { name: 'Saved snapshot detail' }).waitFor(); validated = true;
      await button('Compare current').click(); await p().getByRole('region', { name: 'Order component comparison' }).waitFor();
      const row = p().getByRole('region', { name: 'Order component comparison' }).getByRole('row').filter({ hasText: 'Product cost' });
      assert.match(await row.innerText(), /Synthetic Customer/); assert.match(await row.innerText(), /\$600.00/); assert.match(await row.innerText(), /\$650.00/);
      assert.match(await row.innerText(), /awaiting validation/); assert.match(await row.innerText(), /Actual - (confirmed|validated bill) allocation/); assert.equal(captureCalls().length, 0);
      assert.equal(savedRows[0].document.current.totals.shipment_cost_cents, documentFixture().current.totals.shipment_cost_cents);
    });
    await test('equal-dollar pending to validated review is visible without changing financial values', async () => {
      await reset(); await loadSaved(); customDoc = documentFixture(); const cost = customDoc.current.rows.find(r => r.category === 'base_cost');
      cost.bill_review_status = 'validated'; cost.cost_evidence.bills.forEach(b => b.review_status = 'validated');
      await button('Compare current').click(); const row = p().getByRole('region', { name: 'Order component comparison' }).getByRole('row').filter({ hasText: 'Product cost' }); await row.waitFor();
      assert.match(await row.innerText(), /awaiting validation/); assert.match(await row.innerText(), /Actual - confirmed allocation/); assert.match(await row.innerText(), /Evidence changed/);
      assert.equal(await row.getByRole('cell').last().innerText(), '$0.00\nEvidence changed');
      await row.getByRole('button', { name: 'Bill FIX-BILL-1', exact: true }).last().click(); assert.equal((await page.evaluate(() => window.links)).at(-1).bill_id, billId);
      assert.equal(captureCalls().length, 0);
    });
    await test('estimate to bill comparison keeps configured rate and old evidence immutable', async () => {
      await reset(); const s = snapshot(); s.document.current = clone(s.document.reconstructed_baseline); delete s.document.current.kind; savedRows = [s];
      await button('Load history').click(); await p().getByLabel('Saved snapshot').selectOption(snapshotId); await button('Load snapshot').click(); await button('Compare current').click();
      const row = p().getByRole('region', { name: 'Order component comparison' }).getByRole('row').filter({ hasText: 'Product cost' }); await row.waitFor();
      assert.match(await row.innerText(), /\$500.00/); assert.match(await row.innerText(), /\$600.00/); assert.match(await row.innerText(), /Estimated \/ entered cost/); assert.match(await row.innerText(), /awaiting validation/);
      assert.equal(savedRows[0].document.current.rows.find(r => r.category === 'base_cost').cents, 50000); assert.equal(captureCalls().length, 0);
    });
    await test('changed selection or missing component is not reported as a zero-cost variance', async () => {
      await reset(); await loadSaved(); customDoc = documentFixture(); const cost = customDoc.current.rows.find(r => r.category === 'base_cost'); cost.report_selected = false; cost.included = false;
      customDoc.current.rows = customDoc.current.rows.filter(r => r.category !== 'freight_cost'); await button('Compare current').click();
      const rows = p().getByRole('region', { name: 'Order component comparison' }).getByRole('row'); await rows.filter({ hasText: 'Product cost' }).waitFor();
      assert.match(await rows.filter({ hasText: 'Product cost' }).innerText(), /Inclusion changed/); assert.match(await rows.filter({ hasText: 'Product cost' }).getByRole('cell').last().innerText(), /Not available/);
      assert.match(await rows.filter({ hasText: 'Freight cost' }).innerText(), /Not in this snapshot/); assert.match(await rows.filter({ hasText: 'Freight cost' }).getByRole('cell').last().innerText(), /Not available/);
    });
    await test('null costs stay unavailable and comparison never substitutes zero', async () => {
      await reset(); await loadSaved(); customDoc = documentFixture(); customDoc.current.rows.find(r => r.category === 'base_cost').cents = null; customDoc.current.totals.shipment_cost_cents = null;
      await button('Compare current').click(); const row = p().getByRole('region', { name: 'Order component comparison' }).getByRole('row').filter({ hasText: 'Product cost' }); await row.waitFor();
      assert.match(await row.innerText(), /Not available/); assert.doesNotMatch(await row.innerText(), /\$0.00/);
    });
    await test('source events stale preview only; no fetch or capture', async () => { await reset(); await draft(); await noFetch(() => page.evaluate(() => window.dispatchEvent(new Event('nt-ktc-expenses-changed')))); assert.equal(await button('Save snapshot').isDisabled(), true); assert.match(await p().innerText(), /Preview is stale/); });
    await test('source change during explicit read marks returned preview stale, without retry', async () => {
      await reset(); mode = 'hold_preview'; release = null; await button('Preview current values').click();
      for (let i = 0; !release && i < 40; i++) await page.waitForTimeout(25); assert.ok(release);
      await page.evaluate(() => window.dispatchEvent(new Event('nt-ktc-expenses-changed'))); release(); await p().getByRole('region', { name: 'Unsaved current-as-of preview' }).waitFor();
      assert.match(await p().innerText(), /Preview is stale/); assert.equal(requests.length, 1); assert.equal(captureCalls().length, 0); mode = 'ok';
    });
    await test('strictly invalid financial evidence is rejected instead of displayed', async () => {
      await reset(); customDoc = documentFixture(); delete customDoc.rules; await button('Preview current values').click(); await p().getByRole('alert').waitFor();
      assert.equal(await p().getByRole('region', { name: 'Unsaved current-as-of preview' }).count(), 0); assert.equal(captureCalls().length, 0);
    });
    await test('failed explicit comparison keeps immutable saved detail but marks prior comparison stale', async () => {
      await reset(); await loadSaved(); await button('Compare current').click(); await p().getByRole('region', { name: 'Order component comparison' }).waitFor(); mode = 'unavailable';
      await button('Compare current').click(); await p().getByRole('alert').waitFor(); assert.match(await p().innerText(), /Current comparison is stale/);
      assert.equal(await p().getByRole('region', { name: 'Saved snapshot detail' }).count(), 1); assert.equal(captureCalls().length, 0);
    });
    await test('409 stales preview and has no false success or automatic retry', async () => { await reset(); await draft(); mode = 'conflict'; await confirmSave(); await p().getByRole('alert').waitFor(); assert.equal(await button('Save snapshot').isDisabled(), true); assert.equal(captureCalls().length, 1); assert.equal(committed.size, 0); assert.doesNotMatch(await p().innerText(), /Snapshot saved:/); });
    await test('request never arrived: same payload survives close/reopen and manual retry after outcome', async () => {
      await reset(); await draft(); mode = 'never_arrived'; await confirmSave(); await p().getByRole('alert').waitFor(); const original = clone(captureCalls()[0].body);
      page.once('dialog', d => d.accept()); await button('Close profitability snapshots').click(); await page.getByRole('button', { name: 'Reopen snapshots', exact: true }).click();
      await button('Check save outcome').click(); await button('Retry same save request').waitFor(); assert.equal(captureCalls().length, 1); assert.equal(committed.size, 0);
      page.once('dialog', d => d.accept()); await button('Retry same save request').click(); await p().getByRole('status').filter({ hasText: 'Snapshot saved:' }).waitFor();
      assert.deepEqual(captureCalls()[1].body, original); assert.equal(committed.size, 1);
    });
    await test('committed response lost: read-only outcome recovers exactly one snapshot', async () => {
      await reset(); await draft(); mode = 'response_lost'; await confirmSave(); await p().getByRole('alert').waitFor(); assert.equal(committed.size, 1);
      await button('Check save outcome').click(); await p().getByRole('status').filter({ hasText: 'Snapshot saved:' }).waitFor(); assert.equal(captureCalls().length, 1); assert.equal(committed.size, 1);
    });
    await test('actual Accounting unmount/remount retains minimal same-user intent and only explicit outcome reads', async () => {
      await hostDraft(); mode = 'response_lost'; await confirmSave(); await p().getByRole('alert').waitFor(); const original = clone(captureCalls()[0].body), records = await storage();
      assert.equal(records.length, 1); assert.equal(records[0].value.user_id, user); assert.equal(records[0].value.month, '2026-06');
      assert.deepEqual(Object.keys(records[0].value.intent).sort(), ['expected_revision', 'preview_hash', 'reason', 'request_id']); assert.equal(records[0].value.document, undefined);
      assert.doesNotMatch(JSON.stringify(records), /Synthetic Customer|shipment_cost|current.*rows/);
      await noFetch(async () => { await page.evaluate(() => window.setMounted(false)); await page.getByText('Another accounting section').waitFor(); await page.evaluate(() => window.setMounted(true)); await page.getByRole('button', { name: 'Profitability snapshots', exact: true }).click(); });
      assert.match(await p().innerText(), new RegExp(original.request_id)); assert.equal(await button('Preview current values').isDisabled(), true); assert.equal(await button('Retry same save request').count(), 0);
      await button('Check save outcome').click(); await p().getByRole('status').filter({ hasText: 'Snapshot saved:' }).waitFor(); assert.equal(captureCalls().length, 1); assert.equal(committed.size, 1); assert.deepEqual(await storage(), []);
      assert.equal(requests.filter(r => r.path !== endpoint).length, 0);
    });
    await test('reload same user after never-arrived request restores month and retries only exact intent after outcome', async () => {
      await hostDraft(); mode = 'never_arrived'; await confirmSave(); await p().getByRole('alert').waitFor(); const original = clone(captureCalls()[0].body), count = requests.length;
      page.once('dialog', d => d.accept()); await page.reload(); await page.getByRole('button', { name: 'Profitability snapshots', exact: true }).click(); await button('Check save outcome').waitFor();
      assert.equal(requests.length, count); assert.equal(await p().getByLabel('Snapshot month').inputValue(), '2026-06'); assert.match(await p().innerText(), new RegExp(original.request_id));
      await button('Check save outcome').click(); await button('Retry same save request').waitFor(); assert.equal(captureCalls().length, 1);
      page.once('dialog', d => d.accept()); await button('Retry same save request').click(); await p().getByRole('status').filter({ hasText: 'Snapshot saved:' }).waitFor();
      assert.deepEqual(captureCalls()[1].body, original); assert.equal(committed.size, 1); assert.deepEqual(await storage(), []);
    });
    await test('in-flight save survives actual Accounting unmount without accepting late response', async () => {
      await hostDraft(); mode = 'hold'; release = null; await confirmSave(); for (let i = 0; !release && i < 40; i++) await page.waitForTimeout(25); assert.ok(release);
      const original = captureCalls()[0].body; await page.evaluate(() => window.setMounted(false)); await page.getByText('Another accounting section').waitFor(); release(); await page.waitForTimeout(100);
      await noFetch(async () => { await page.evaluate(() => window.setMounted(true)); await page.getByRole('button', { name: 'Profitability snapshots', exact: true }).click(); });
      assert.match(await p().innerText(), new RegExp(original.request_id)); assert.doesNotMatch(await p().innerText(), /Snapshot saved:/); mode = 'ok';
      await button('Check save outcome').click(); await p().getByRole('status').filter({ hasText: 'Snapshot saved:' }).waitFor(); assert.equal(captureCalls().length, 1);
    });
    await test('other user, role loss and permission-scope change purge recovery without leaking saved intent', async () => {
      for (const change of ['user', 'role', 'scope']) {
        await hostDraft(); mode = 'never_arrived'; await confirmSave(); await p().getByRole('alert').waitFor(); const original = captureCalls()[0].body;
        if (change === 'user') await page.evaluate(() => window.setProfile({ id: '10000000-0000-4000-8000-000000000002', role: 'super_admin' }));
        if (change === 'role') await page.evaluate(() => window.setProfile({ id: '10000000-0000-4000-8000-000000000001', role: 'staff' }));
        if (change === 'scope') await page.evaluate(() => window.setPerms({ 'pnl.view': false }));
        await page.waitForTimeout(100); assert.deepEqual(await storage(), []); assert.doesNotMatch(await page.locator('body').innerText(), new RegExp(original.request_id));
        await page.evaluate(() => { window.setProfile({ id: '10000000-0000-4000-8000-000000000001', role: 'super_admin' }); window.setPerms({}); });
        await page.getByRole('button', { name: 'Profitability snapshots', exact: true }).click(); assert.equal(await button('Check save outcome').count(), 0); assert.equal(captureCalls().length, 1);
      }
    });
    await test('scope invalidation clears persisted recovery; session storage failure prevents any capture', async () => {
      await reset(); await draft(); mode = 'never_arrived'; await confirmSave(); await p().getByRole('alert').waitFor(); assert.equal((await storage()).length, 1); mode = 'denied';
      await button('Check save outcome').click(); await p().getByRole('alert').waitFor(); assert.deepEqual(await storage(), []); assert.equal(await button('Check save outcome').count(), 0);
      await reset(); await draft(); await page.evaluate(() => { window.originalStorageSet = Storage.prototype.setItem; Storage.prototype.setItem = () => { throw new Error('fixture storage blocked'); }; });
      await confirmSave(); await p().getByRole('alert').waitFor(); assert.match(await p().innerText(), /No save was sent/); assert.equal(captureCalls().length, 0); assert.equal(await p().getByLabel('Reason for snapshot').inputValue(), 'Synthetic June cost review');
      await page.evaluate(() => { Storage.prototype.setItem = window.originalStorageSet; });
    });
    await test('malformed capture confirmation keeps request and offers only outcome check', async () => {
      await reset(); await draft(); mode = 'malformed'; await confirmSave(); await p().getByRole('alert').waitFor(); assert.equal(await button('Preview current values').isDisabled(), true); assert.equal(await button('Save snapshot').isDisabled(), true);
      assert.equal(await button('Check save outcome').count(), 1); assert.equal(captureCalls().length, 1);
    });
    await test('403 clears evidence; reopening permits explicit re-verification only', async () => {
      await reset(); await preview(); mode = 'denied'; await button('Load history').click(); await p().getByRole('alert').waitFor(); assert.equal(await p().getByRole('region', { name: 'Unsaved current-as-of preview' }).count(), 0);
      await button('Close profitability snapshots').click(); mode = 'ok'; await noFetch(() => page.getByRole('button', { name: 'Reopen snapshots', exact: true }).click()); await preview();
    });
    await test('missing storage differs from verified empty history', async () => {
      await reset(); mode = 'missing'; await button('Load history').click(); await p().getByRole('alert').waitFor(); assert.match(await p().innerText(), /not installed/); assert.doesNotMatch(await p().innerText(), /No saved snapshots/);
      mode = 'ok'; await button('Load history').click(); await p().getByRole('region', { name: 'Immutable snapshot history' }).waitFor(); assert.match(await p().innerText(), /No saved snapshots/);
    });
    await test('dirty close cancellation and pending capture block duplicate/close; inactive interruption retains request', async () => {
      await reset(); await draft(); page.once('dialog', d => d.dismiss()); await button('Close profitability snapshots').click(); assert.equal(await p().isVisible(), true);
      mode = 'hold'; release = null; await confirmSave(); assert.equal(await button('Close profitability snapshots').isDisabled(), true); assert.equal(await button('Save snapshot').isDisabled(), true);
      for (let i = 0; !release && i < 40; i++) await page.waitForTimeout(25); assert.ok(release);
      await page.evaluate(() => window.setActive(false)); await page.evaluate(() => window.setActive(true)); await p().getByRole('alert').waitFor(); assert.equal(await button('Check save outcome').count(), 1);
      if (release) release(); await page.waitForTimeout(100); assert.equal(captureCalls().length, 1); assert.doesNotMatch(await p().innerText(), /Snapshot saved:/);
    });
    await test('permission and user switch clear old evidence without automatic reads', async () => {
      await reset(); await preview(); const n = requests.length; await page.evaluate(() => window.setProfile({ id: 'another-fixture-user', role: 'staff' })); await page.waitForTimeout(80);
      assert.equal(await p().count(), 0); assert.equal(requests.length, n); await page.evaluate(() => window.setProfile({ id: 'another-fixture-user', role: 'super_admin' })); await p().waitFor(); assert.doesNotMatch(await p().innerText(), /Synthetic Customer/); assert.equal(requests.length, n);
    });
    await test('actual report opener/close never posts report; invoice and bill callbacks work without report loaded', async () => {
      await reset(true); await page.getByRole('button', { name: 'Profitability snapshots', exact: true }).click(); await p().waitFor(); assert.equal(requests.length, 0);
      await p().getByLabel('Snapshot month').fill('2026-06'); await preview(); await p().locator('summary').filter({ hasText: /^Order costs and source records$/ }).click();
      await p().getByRole('button', { name: 'Invoice FIX-INV-1', exact: true }).first().click(); await page.getByRole('dialog', { name: 'Invoice evidence' }).waitFor(); assert.match(await page.getByRole('dialog').innerText(), /fixture-invoice/); await page.keyboard.press('Escape');
      await p().getByRole('button', { name: 'Bill FIX-BILL-1', exact: true }).first().click(); const links = await page.evaluate(() => window.links); assert.equal(links[0].id, billId); assert.equal(links[0].bill_number, 'FIX-BILL-1');
      await button('Close profitability snapshots').click(); assert.equal(requests.some(r => r.path !== endpoint), false);
    });
    await test('keyboard opener, heading focus, explicit preview and Escape return focus without report POST', async () => {
      await reset(true); const opener = page.getByRole('button', { name: 'Profitability snapshots', exact: true }); await opener.focus(); await page.keyboard.press('Enter');
      await p().waitFor(); assert.equal(await p().getByRole('heading', { name: 'Profitability snapshots', exact: true }).evaluate(n => n === document.activeElement), true);
      await p().getByLabel('Snapshot month').fill('2026-06');
      await button('Preview current values').focus(); await page.keyboard.press('Enter'); await p().getByRole('region', { name: 'Unsaved current-as-of preview' }).waitFor();
      await button('Close profitability snapshots').focus(); await page.keyboard.press('Escape'); assert.equal(await opener.evaluate(n => n === document.activeElement), true);
      assert.equal(requests.filter(r => r.path !== endpoint).length, 0); assert.equal(captureCalls().length, 0);
    });
    await test('non-superadmin report has no snapshot opener', async () => { await reset(true); await page.evaluate(() => window.setProfile({ id: 'fixture-staff', role: 'staff' })); await page.waitForTimeout(80); assert.equal(await page.getByRole('button', { name: 'Profitability snapshots', exact: true }).count(), 0); assert.equal(requests.length, 0); });
    for (const width of [1440, 390, 320]) await test('viewport ' + width + ' actual panel, comparison, controls and evidence', async () => {
      await page.setViewportSize({ width, height: 1000 }); await reset(); await loadSaved(); validated = true; await button('Compare current').click(); await p().getByRole('region', { name: 'Order component comparison' }).waitFor();
      const bounds = await page.evaluate(() => ({ width: document.documentElement.scrollWidth, viewport: innerWidth,
        controls: [...document.querySelectorAll('input,select,textarea,button')].filter(n => n.getClientRects().length && !n.closest('[role="region"][tabindex="0"]')).filter(n => n.getBoundingClientRect().left < -1 || n.getBoundingClientRect().right > innerWidth + 1).map(n => n.textContent) }));
      assert.ok(bounds.width <= width + 1, JSON.stringify(bounds)); assert.deepEqual(bounds.controls, []); await page.screenshot({ path: path.join(output, 'snapshots-' + width + '.png'), fullPage: true });
      await p().getByRole('region', { name: 'Saved current-as-of values' }).locator('summary').filter({ hasText: 'Configured costs in this document without Hub bills' }).click();
      await p().getByRole('region', { name: 'Saved current-as-of values' }).locator('details').filter({ has: page.locator('summary').filter({ hasText: 'Configured costs in this document without Hub bills' }) }).last().locator('summary').filter({ hasText: 'Cost basis and configured values' }).first().click();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.screenshot({ path: path.join(output, 'snapshot-cost-evidence-' + width + '.png'), fullPage: true });
    });
    await test('no real network, browser errors, auto financial writes or edit/delete actions', async () => { assert.deepEqual(external, []); assert.deepEqual(errors, []); assert.equal(await p().getByRole('button', { name: /delete|edit snapshot|month close|lock/i }).count(), 0); });
  } finally { if (release) release(); if (browser) await browser.close(); await new Promise(r => server.close(r)); fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ passed, failed, errors, external, requests }, null, 2)); }
  console.log(`${passed.length} passed; ${failed.length} failed. Artifacts: ${output}`); process.exitCode = failed.length ? 1 : 0;
}
main().catch(e => { console.error(e); process.exitCode = 1; });

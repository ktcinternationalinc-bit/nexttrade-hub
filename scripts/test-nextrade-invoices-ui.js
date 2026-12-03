// Local-only fixture: real panel, CompanyBooksTab, hubFetch, CSV scoper and parser.
// Other Company Books panels and persistent storage are stand-ins. No production access.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const repo = path.resolve(__dirname, '..'), req = createRequire(path.join(repo, 'package.json'));
const babel = req('next/dist/compiled/babel/core');
req('sucrase/register');
const { parseNextradeInvoiceRequest, nextradeInvoicePolicy } = require('../src/lib/nextrade-invoices-server');
const output = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'nextrade-invoices-ui-'));
const read = file => fs.readFileSync(path.join(repo, file), 'utf8');
const compile = file => babel.transformSync(read(file), { babelrc: false, configFile: false,
  presets: [req('next/dist/compiled/babel/preset-react')], plugins: [req('next/dist/compiled/babel/plugin-transform-modules-commonjs')] }).code;
const csv = 'Invoice Number,Invoice Date,Customer,Currency,Status,Subtotal,Tax,Total,Description,Quantity,Line Amount\nNT-NEW,2026-11-20,Paper buyer,CAD,SENT,100,5,105,Paper rolls,10,100';
const journalHeader = 'Transaction ID,Transaction Date,Account Group,Account Name,Invoice Number,Customer,Transaction Description,Transaction Line Description,Debit Amount (Two Column Approach),Credit Amount (Two Column Approach)';
const journal = journalHeader + '\nj-new,2026-11-20,Income,Sales,J-NEW,Paper buyer,Invoice,Paper sale,0,100\nj-new,2026-11-20,Assets,Accounts Receivable,,Paper buyer,Invoice,Balance,100,0\nj-old,2026-05-20,Income,Sales,J-OLD,Paper buyer,Invoice,Old sale,0,100\nj-old,2026-05-20,Assets,Accounts Receivable,,Paper buyer,Invoice,Balance,100,0\nj-pay,2026-11-21,Assets,Bank,,Paper buyer,Receipt,Payment,100,0\nj-pay,2026-11-21,Assets,Accounts Receivable,,Paper buyer,Receipt,Payment,0,100';
const invoice = (n, extra = {}) => nextradeInvoicePolicy({ id: `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`, source_key: `wave:fixture:invoice:${n}`,
  invoice_number: `NT-${n}`, invoice_date: '2026-11-18', customer: 'Industrial paper buyer', currency: 'USD', status: 'sent',
  subtotal: 100, tax: 5, total: 105, included: false, revision: 1,
  line_items: [{ product: 'Paper roll', description: 'Recovered fiber rolls', quantity: 10, amount: 100 }], ...extra });

(async () => {
  const css = read('src/components/NextradeInvoicesPanel.module.css');
  const styles = Object.fromEntries([...css.matchAll(/\.([a-zA-Z][\w-]*)/g)].map(match => [match[1], match[1]]));
  const definitions = [
    ['../lib/hub-fetch', 'src/lib/hub-fetch.js'], ['../lib/expense-report-events', 'src/lib/expense-report-events.js'],
    ['../lib/nextrade-invoice-csv-scope', 'src/lib/nextrade-invoice-csv-scope.js'],
    ['./NextradeUnitAmendments', 'src/components/NextradeUnitAmendments.jsx'],
    ['./NextradeInvoicesPanel', 'src/components/NextradeInvoicesPanel.jsx'], ['component', 'src/components/CompanyBooksTab.jsx'],
  ].map(([name, file]) => `define(${JSON.stringify(name)}, function(require,exports){${compile(file)}});`).join('\n');
  const script = `const modules={};function define(name,fn){const exports={};fn(require,exports);modules[name]=exports;}
    function require(name){if(name==='react')return React;if(name==='lucide-react')return LucideReact;if(name==='xlsx')return XLSX;
      if(name.endsWith('.module.css'))return ${JSON.stringify(styles)};if(modules[name])return modules[name];
      if(name==='./supabase')return {supabase:{auth:{getSession:async()=>({data:{session:{access_token:'fixture-bearer'}}})}}};
      if(name==='../lib/companies')return {companyByKey:key=>({key,id:key==='nextrade'?'NEXTRADE_BOOKS':'RTM_BOOKS',label:key==='nextrade'?'Nextrade':'RTM'})};
      if(name==='../lib/company-rule-learn')return {lineShown:()=>true};
      if(name.startsWith('../lib/'))return {};if(name.startsWith('./'))return {__esModule:true,default:()=>null};throw Error('Missing fixture module '+name);}
    ${definitions}
    window.expenseEvents=[];window.addEventListener('nt-ktc-expenses-changed',event=>window.expenseEvents.push(event.detail));
    window.unitEvents=0;window.addEventListener('nt-nextrade-cost-units-changed',()=>window.unitEvents++);
    function App(){const [config,setConfig]=React.useState({company:'nextrade',canManage:true,active:true});window.setFixtureConfig=setConfig;
      return React.createElement(modules.component.default,{...config,key:config.company+':'+config.canManage,userProfile:{id:'fixture-user'}});}
    ReactDOM.createRoot(document.getElementById('app')).render(React.createElement(App));`;
  const globalTree = req('postcss').parse(read('src/app/globals.css'));
  globalTree.walkAtRules('import', rule => rule.remove());
  const globalCss = (await req('postcss')([req('tailwindcss')({ content: [{ raw: read('src/components/CompanyBooksTab.jsx'), extension: 'jsx' }], theme: { extend: {} }, plugins: [] })]).process(globalTree, { from: undefined })).css;
  const assets = {
    '/react.js': fs.readFileSync(path.join(path.dirname(req.resolve('react/package.json')), 'umd/react.development.js')),
    '/react-dom.js': fs.readFileSync(path.join(path.dirname(req.resolve('react-dom/package.json')), 'umd/react-dom.development.js')),
    '/lucide.js': fs.readFileSync(path.join(path.dirname(req.resolve('lucide-react/package.json')), 'dist/umd/lucide-react.js')),
    '/xlsx.js': fs.readFileSync(path.join(path.dirname(req.resolve('xlsx/package.json')), 'dist/xlsx.full.min.js')),
    '/app.js': script, '/style.css': globalCss + '\n' + css + '\nbody{margin:0;background:#eef2f3;font-family:Arial,sans-serif}main{padding:20px}@media(max-width:600px){main{padding:6px}}',
  };
  const server = http.createServer((request, response) => {
    if (assets[request.url]) { response.setHeader('Content-Type', request.url.endsWith('.css') ? 'text/css' : 'text/javascript'); return response.end(assets[request.url]); }
    if (request.url === '/') { response.setHeader('Content-Type', 'text/html'); return response.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><main id="app"></main><script src="/react.js"></script><script>window.react=React;</script><script src="/react-dom.js"></script><script src="/lucide.js"></script><script src="/xlsx.js"></script><script src="/app.js"></script></body></html>'); }
    response.statusCode = 404; response.end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  console.log('Fixture server: http://127.0.0.1:' + server.address().port);
  let browser;
  try {
    const { chromium } = process.env.PLAYWRIGHT_MODULE_PATH ? require(process.env.PLAYWRIGHT_MODULE_PATH) : req('playwright');
    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.addInitScript(() => {
      const fetch = window.fetch;
      window.unitRequestSignals = [];
      window.fetch = (url, init) => {
        if (String(url).endsWith('/nextrade-invoices')) {
          const action = JSON.parse(init.body).action;
          if (['review_units', 'amend_units'].includes(action)) window.unitRequestSignals.push({ action, signal: init.signal });
        }
        return fetch(url, init);
      };
    });
    const requests = [], errors = [];
    page.on('pageerror', error => { errors.push(error.message); console.error('Browser:', error.message); });
    let rows = [invoice(1, { included: true }), invoice(2, { currency: 'CAD' }), invoice(3, { invoice_date: '2026-05-01' }),
      invoice(4, { status: 'void' }), invoice(5, { status: 'draft', currency: 'EUR' })];
    let mode = 'success', hold = null, unitGate = null, hasMore = false, canAmend = false, corrected = false;
    const batch = [1, 2].map(n => ({ invoice_id: invoice(30 + n).id, invoice_number: 'UNIT-' + n, invoice_revision: 2,
      source_hash: 'c'.repeat(64), evidence_id: invoice(20 + n).id, original_evidence_hash: 'd'.repeat(64),
      line_position: 1, product_code: 'Fabric', old_unit: 'lb', new_unit: 'yd', quantity: String(n * 10),
      selling_price_usd: '2.75', line_sales_usd: n * 27.5, source: { kind: 'user_confirmation',
        confirmed_date: '2026-06-10', statement: 'Sold by the yard.', reference: 'Fixture approval' } }));
    await page.route('**/api/accounting/company-books', route => route.fulfill({ json: { ok: true, lines: [], categories: [], accounts: [] } }));
    await page.route('**/api/accounting/nextrade-invoices', async route => {
      const body = route.request().postDataJSON(); requests.push(body);
      assert.equal(route.request().headers().authorization, 'Bearer fixture-bearer'); assert.equal(body.user_id, 'fixture-user');
      if (hold) await hold;
      if (mode === 'denied') return route.fulfill({ status: 403, json: { ok: false, error: 'NextTrade View permission is required.' } });
      if (mode === 'failure') return route.fulfill({ status: 503, json: { ok: false, error: 'Invoice storage unavailable.' } });
      if (body.action === 'list') return route.fulfill({ json: { ok: true, rows: (body.offset ? [invoice(6)] : rows).map(({ line_items, ...header }) => header), has_more: hasMore && !body.offset, limit: body.limit, offset: body.offset, can_manage: true, can_amend_units: canAmend } });
      if (['review_units', 'amend_units'].includes(body.action)) {
        assert(canAmend); assert.deepEqual(body.amendments, batch);
        assert.equal(body.actor, undefined); assert.equal(body.floor, undefined);
        const gate = unitGate;
        if (gate?.action === body.action) {
          gate.arrived();
          await gate.response;
          if (gate.outcome === 'network-failure') {
            corrected = true; // The transaction committed, but its response was lost.
            return route.abort('failed');
          }
        }
        if (body.action === 'review_units') return route.fulfill({ json: {ok:true,rows:batch.map(item => ({
          ...item,invoice_date:'2026-11-18',customer:'Fixture customer '+item.invoice_number,unit_price:item.selling_price_usd,amount:item.line_sales_usd,
          captured_unit:'lb',effective_unit:corrected?'yd':'lb',proposed_unit:'yd',already_recorded:corrected,...item.source }))} });
        if (mode === 'stale-unit') return route.fulfill({ status:409,json:{ok:false,error:'The invoice source changed.'} });
        corrected = true;
        return route.fulfill({ json:{ok:true,inserted:2,amendment_ids:[invoice(40).id,invoice(41).id]} });
      }
      if (body.action === 'detail') {
        const found = rows.find(row => row.id === body.id);
        const row = corrected && batch.some(item=>item.invoice_id===found.id)
          ? {...found,line_items:found.line_items.map(line=>({...line,unit:'yd',captured_unit:'lb'}))} : found;
        return route.fulfill({ json:{ok:true,row} });
      }
      if (body.action === 'selection') {
        if (mode === 'conflict') return route.fulfill({ status: 409, json: { ok: false, error: 'This invoice changed. Reload it before changing selection.' } });
        const index = rows.findIndex(row => row.id === body.id);
        assert.equal(body.revision, rows[index].revision); assert.equal(typeof body.included, 'boolean');
        rows[index] = { ...rows[index], included: body.included, revision: rows[index].revision + 1 };
        return route.fulfill({ json: { ok: true, row: rows[index] } });
      }
      assert(['preview', 'import'].includes(body.action));
      const parsed = parseNextradeInvoiceRequest(body);
      if (body.action === 'preview') return route.fulfill({ json: { ok: true, ...parsed, invoices: parsed.invoices.map(nextradeInvoicePolicy), can_import: !parsed.errors.length && !!parsed.invoices.length } });
      assert.equal(parsed.errors.length, 0, JSON.stringify(parsed.errors));
      let inserted = 0, unchanged = 0;
      for (const item of parsed.invoices) {
        if (rows.some(row => row.source_key === item.source_key)) { unchanged++; continue; }
        rows.push(invoice(rows.length + 10, item)); inserted++;
      }
      return route.fulfill({ json: { ok: true, inserted, updated: 0, unchanged, rows, warnings: parsed.warnings } });
    });
    await page.goto('http://127.0.0.1:' + server.address().port);
    await page.getByRole('button', { name: 'Invoices', exact: true }).waitFor();
    assert.equal(requests.length, 0, 'Invoices do not fetch from the Transactions tab');
    await page.getByRole('button', { name: 'Invoices', exact: true }).click();
    const panel = page.getByRole('region', { name: 'Nextrade invoices', exact: true });
    const saved = page.getByRole('region', { name: 'Saved invoices', exact: true });
    const loaded = () => panel.getByRole('status').filter({ hasText: /invoices loaded/ }).waitFor();
    const refresh = async () => { const response = page.waitForResponse(r => r.url().endsWith('/nextrade-invoices')); await panel.getByRole('button', { name: 'Refresh invoices', exact: true }).click(); await response; await loaded(); };
    await loaded();
    assert.equal(requests.length, 1); assert.equal(requests[0].from, '2026-06-01'); assert.match(requests[0].to, /^\d{4}-\d{2}-\d{2}$/);
    assert(await saved.getByLabel('Include invoice NT-3', { exact: true }).isDisabled());
    assert(await saved.getByLabel('Include invoice NT-4', { exact: true }).isDisabled());
    await saved.getByText('Draft / provisional', { exact: true }).waitFor();
    assert(!(await saved.getByLabel('Include invoice NT-5', { exact: true }).isDisabled()), 'Backend-approved draft is selectable as provisional sales');
    const totals = panel.getByRole('region', { name: 'Invoice totals by currency', exact: true });
    assert.equal(await totals.getByRole('row').count(), 4);
    await totals.getByText('Invoice totals including tax / loaded invoices', { exact: true }).waitFor();
    assert.equal(await totals.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'USD', exact: true }) }).getByRole('cell').first().innerText(), '$105.00');
    await saved.getByRole('button', { name: 'Expand invoice NT-1', exact: true }).click();
    await saved.getByRole('table', { name: 'Line items for NT-1', exact: true }).getByText('Recovered fiber rolls', { exact: true }).waitFor();
    assert.equal(requests.at(-1).action, 'detail');
    const beforeReopen = requests.length;
    await saved.getByRole('button', { name: 'Collapse invoice NT-1', exact: true }).click();
    await saved.getByRole('button', { name: 'Expand invoice NT-1', exact: true }).click();
    assert.equal(requests.length, beforeReopen, 'Loaded details are cached until manual list refresh');
    const beforeDates = requests.length;
    await panel.getByLabel('From', { exact: true }).fill('2026-07-01');
    await panel.getByText(/Filters changed/).waitFor();
    assert.equal(requests.length, beforeDates); assert(await saved.getByLabel('Include invoice NT-1', { exact: true }).isDisabled());
    await refresh(); assert.equal(requests.at(-1).from, '2026-07-01');
    let release; hold = new Promise(resolve => { release = resolve; });
    const beforeSelection = requests.length;
    await saved.getByLabel('Include invoice NT-1', { exact: true }).click();
    await saved.getByText('Saving...', { exact: true }).waitFor();
    assert(await saved.getByLabel('Include invoice NT-2', { exact: true }).isDisabled());
    hold = null; release();
    await saved.getByText('Saving...', { exact: true }).waitFor({ state: 'detached' });
    assert(!(await saved.getByLabel('Include invoice NT-1', { exact: true }).isChecked()));
    assert.equal(requests.length, beforeSelection + 1); assert.equal(requests.at(-1).action, 'selection');
    assert.equal(await page.evaluate(() => window.expenseEvents.length), 1);
    const beforeDraft = requests.length;
    await saved.getByLabel('Include invoice NT-5', { exact: true }).click();
    await saved.locator('input[aria-label="Include invoice NT-5"]:checked').waitFor();
    assert.equal(requests.length, beforeDraft + 1); assert.equal(requests.at(-1).action, 'selection');
    await saved.getByText('Draft / provisional', { exact: true }).waitFor();
    mode = 'conflict'; await saved.getByLabel('Include invoice NT-2', { exact: true }).click();
    await panel.getByRole('alert').filter({ hasText: 'This invoice changed' }).waitFor();
    assert(!(await saved.getByLabel('Include invoice NT-2', { exact: true }).isChecked()));
    assert(await saved.getByLabel('Include invoice NT-1', { exact: true }).isDisabled()); mode = 'success'; await refresh();
    const upload = async (text, name = 'invoices.csv') => {
      await panel.getByLabel('CSV file', { exact: true }).setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });
      await panel.getByLabel('Export currency', { exact: true }).selectOption('USD');
      await panel.getByRole('button', { name: 'Preview CSV', exact: true }).click();
    };
    await upload(csv);
    const preview = page.getByRole('region', { name: 'Invoice preview', exact: true });
    await preview.getByText('NT-NEW', { exact: true }).waitFor();
    await preview.getByText('CAD', { exact: true }).waitFor();
    assert.equal(requests.at(-1).ledger_currency, 'USD', 'Invoice CSV currency remains independent of export currency');
    assert(await panel.getByRole('button', { name: 'Import invoices', exact: true }).isDisabled());
    await panel.getByLabel('I confirm this file belongs to Nextrade LLC.', { exact: true }).check();
    const importsBefore = requests.filter(r => r.action === 'import').length;
    await panel.getByRole('button', { name: 'Import invoices', exact: true }).click();
    await panel.getByText(/Import completed/).waitFor();
    assert.equal(requests.filter(r => r.action === 'import').length, importsBefore + 1);
    assert.equal(requests.at(-1).confirmed_company_name, 'Nextrade LLC');
    assert.equal(requests.at(-1).source_business_id, 'ab963999-2347-4d70-9c92-1795c39c6f21');
    await refresh();
    assert(!(await saved.getByLabel('Include invoice NT-1', { exact: true }).isChecked()), 'Import preserves prior excluded choice');
    const selected = page.waitForResponse(r => r.url().endsWith('/nextrade-invoices') && r.request().postDataJSON().action === 'selection');
    await saved.getByLabel('Include invoice NT-NEW', { exact: true }).click(); await selected;
    await saved.locator('input[aria-label="Include invoice NT-NEW"]:checked').waitFor();
    await upload(csv); await preview.waitFor();
    await panel.getByLabel('I confirm this file belongs to Nextrade LLC.', { exact: true }).check();
    await panel.getByRole('button', { name: 'Import invoices', exact: true }).click(); await panel.getByText(/Unchanged: 1/).waitFor();
    await refresh(); assert(await saved.getByLabel('Include invoice NT-NEW', { exact: true }).isChecked(), 'Reimport preserves included choice');
    const largeJournal = journal + '\n' + Array.from({ length: 6000 }, (_, index) => `payment-${index},2026-11-21,Assets,Bank,,Paper buyer,Receipt,${'x'.repeat(260)},100,0`).join('\n');
    assert(Buffer.byteLength(largeJournal) > 1500000);
    await upload(largeJournal, 'full-accounting.csv');
    await preview.getByText('J-NEW', { exact: true }).waitFor();
    assert(Buffer.byteLength(requests.at(-1).csv_text) < 1500000, 'Large original export is scoped before request size checks');
    assert.equal(requests.at(-1).filename, 'full-accounting.csv');
    await upload(journal, 'accounting.csv');
    await preview.getByText('J-NEW', { exact: true }).waitFor();
    assert.equal(await preview.getByText('J-OLD', { exact: true }).count(), 0);
    await preview.getByText('Posted invoice (payment status unavailable)', { exact: true }).waitFor();
    await panel.getByText(/2 of 6 source rows retained/).waitFor();
    assert(!requests.at(-1).csv_text.includes('j-pay')); assert(!requests.at(-1).csv_text.includes('j-old'));
    assert.equal(requests.at(-1).filename, 'accounting.csv');
    await preview.getByRole('button', { name: 'Expand invoice J-NEW', exact: true }).click();
    const journalLine = preview.getByRole('table', { name: 'Line items for J-NEW', exact: true }).getByRole('row').nth(1);
    assert.equal(await journalLine.getByRole('cell').nth(1).innerText(), '-');
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `Page overflow at ${width}`);
      await page.screenshot({ path: path.join(output, `invoices-${width}.png`), fullPage: true });
    }
    await upload('Date,Amount,Description\n2026-11-20,100,Bank receipt', 'bank.csv');
    await panel.getByRole('alert').filter({ hasText: 'Bank transactions cannot be imported as invoices' }).waitFor();
    await panel.getByLabel('I confirm this file belongs to Nextrade LLC.', { exact: true }).check();
    assert(await panel.getByRole('button', { name: 'Import invoices', exact: true }).isDisabled());
    hasMore = true; await refresh();
    await panel.getByText(/loaded invoices only; more invoices available/).waitFor();
    await panel.getByRole('button', { name: 'Load more invoices', exact: true }).click();
    await panel.getByRole('button', { name: 'Load more invoices', exact: true }).waitFor({ state: 'detached' });
    assert(requests.at(-1).offset > 0); hasMore = false;
    assert.equal(await panel.getByText('Invoice unit corrections', { exact:true }).count(),0);
    rows.push(...batch.map((item,i)=>invoice(31+i,{invoice_number:item.invoice_number,customer:'Fixture customer '+item.invoice_number,
      included:true,revision:2,subtotal:item.line_sales_usd,tax:0,total:item.line_sales_usd,
      line_items:[{product_code:item.product_code,unit:item.old_unit,quantity:item.quantity,unit_price:item.selling_price_usd,amount:item.line_sales_usd}]})));
    canAmend = true; await refresh();
    await saved.getByRole('button',{name:'Expand invoice UNIT-1',exact:true}).click();
    const expanded = saved.getByRole('table',{name:'Line items for UNIT-1',exact:true});
    await expanded.getByText('lb',{exact:true}).waitFor();
    const selection = saved.getByLabel('Include invoice UNIT-1',{exact:true});
    assert(await selection.isChecked());
    const invoiceTotal = await selection.locator('xpath=ancestor::tr').getByRole('cell').last().innerText();
    const activity = [];
    const expenseEventsBefore = await page.evaluate(()=>window.expenseEvents.length);
    page.on('request',req=>{if(req.url().includes('/api/accounting/'))activity.push(req);});
    await panel.getByText('Invoice unit corrections', { exact:true }).click();
    const draft = panel.getByLabel('Reviewed correction request (JSON)');
    const reviewLines = panel.getByRole('button', {name:'Review invoice lines'});
    const confirm = panel.getByRole('button', {name:'Confirm and record 2 corrections'});
    const original = JSON.stringify({company_id:'NEXTRADE_BOOKS',action:'amend_units',amendments:batch,actor:'untrusted',floor:null});
    await draft.fill('broken'); await reviewLines.click();
    await panel.getByRole('alert').filter({hasText:'valid correction request'}).waitFor();
    assert.equal(await confirm.count(),0);
    await draft.fill(original); await reviewLines.click(); await confirm.waitFor();
    const checked = panel.getByRole('region',{name:'Reviewed unit corrections'});
    await checked.getByRole('rowheader',{name:/UNIT-1.*Fixture customer UNIT-1/}).waitFor();
    assert.equal(await reviewLines.locator('svg').count(),1);
    assert.equal(await confirm.locator('svg').count(),1);
    assert.deepEqual(await checked.getByRole('row').nth(1).getByRole('cell').allTextContents(),
      ['10','2.75','$27.50','lb','lb','yd','Sold by the yard.2026-06-10 · Fixture approval']);
    assert.equal(requests.filter(r=>r.action==='amend_units').length,0);
    await draft.fill(original + ' '); assert.equal(await confirm.count(),0);
    await reviewLines.click(); mode = 'stale-unit'; await confirm.click();
    await panel.getByRole('alert').filter({hasText:'The invoice source changed.'}).waitFor();
    assert.equal(await confirm.count(),0); assert.equal(corrected,false);
    assert.equal(await page.evaluate(()=>window.unitEvents),1,'Even rejected saves conservatively invalidate cached units');
    mode = 'success'; await reviewLines.click(); await confirm.click();
    await panel.getByText('All reviewed lines use their confirmed units.').waitFor();
    assert.equal(requests.filter(r=>r.action==='amend_units').length,2);
    assert.equal(requests.at(-1).action,'review_units');
    assert.equal(await checked.getByRole('row').nth(2).getByRole('cell').nth(4).innerText(),'yd');
    await panel.getByText(/The Hub recorded 2 new corrections/).waitFor();
    assert.equal(await confirm.count(),0);
    assert(await selection.isChecked());
    assert.equal(await selection.locator('xpath=ancestor::tr').getByRole('cell').last().innerText(),invoiceTotal);
    assert.deepEqual(await page.evaluate(()=>[window.unitEvents,window.expenseEvents.length]),[2,expenseEventsBefore]);
    assert.equal(await expanded.count(),0);
    await selection.locator('xpath=ancestor::tr/following-sibling::tr[1]').getByRole('button',{name:'Load line items'}).click();
    await expanded.getByText('yd',{exact:true}).waitFor();
    await expanded.getByText('$27.50',{exact:true}).waitFor();
    assert(!activity.some(req=>/\/profitability(?:-cash-flow)?(?:\?|$)/.test(req.url())
      || req.url().endsWith('/nextrade-invoices') && ['selection','import','list'].includes(req.postDataJSON()?.action)));
    for (const width of [390,320]) {
      await page.setViewportSize({width,height:900});
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    }
    await page.setViewportSize({width:1440,height:1000});
    for (const navigation of ['inactive', 'dates']) {
      for (const outcome of ['success', 'network-failure']) {
        corrected = false; await refresh();
        await selection.locator('xpath=ancestor::tr/following-sibling::tr[1]').getByRole('button',{name:'Load line items'}).click();
        await expanded.getByText('lb',{exact:true}).waitFor();
        if (!await draft.isVisible()) await panel.getByText('Invoice unit corrections',{exact:true}).click();
        await draft.fill(original); await reviewLines.click(); await confirm.waitFor();
        const eventsBefore = await page.evaluate(()=>window.unitEvents);
        const requestsBefore = requests.length, activityBefore = activity.length;
        const totalsBefore = await totals.innerText();
        const loadedFrom = await panel.getByLabel('From',{exact:true}).inputValue();
        let arrived, respond;
        const dispatched = new Promise(resolve=>{arrived=resolve;});
        unitGate = {action:'amend_units',outcome,arrived,response:new Promise(resolve=>{respond=resolve;})};
        await confirm.click(); await dispatched;
        if (navigation === 'inactive') {
          await page.evaluate(()=>window.setFixtureConfig({company:'nextrade',canManage:true,active:false}));
          await panel.waitFor({state:'hidden'});
        } else {
          await panel.getByLabel('From',{exact:true}).fill('2026-08-01');
          await panel.getByText(/Filters changed/).waitFor();
        }
        assert.equal(await page.getByLabel('Reviewed correction request (JSON)',{exact:true}).count(),0);
        assert.deepEqual(await page.evaluate(()=>{
          const last=window.unitRequestSignals.at(-1);return [last.action,last.signal.aborted];
        }),['amend_units',false],`${navigation}/${outcome}: unmount must not abort a dispatched save`);
        assert.equal(await page.evaluate(()=>window.unitEvents),eventsBefore,'No invalidation before the mutation settles');
        unitGate = null; respond();
        await page.waitForFunction(count=>window.unitEvents===count,eventsBefore+1);
        if (navigation === 'inactive') {
          await page.evaluate(()=>window.setFixtureConfig({company:'nextrade',canManage:true,active:true}));
          await panel.waitFor();
        } else {
          await panel.getByLabel('From',{exact:true}).fill(loadedFrom);
          await panel.getByText(/Filters changed/).waitFor({state:'detached'});
        }
        await panel.getByText('Invoice unit corrections',{exact:true}).waitFor();
        assert.equal(await expanded.count(),0,`${navigation}/${outcome}: old expanded unit cache was cleared`);
        assert(await selection.isChecked());
        assert.equal(await selection.locator('xpath=ancestor::tr').getByRole('cell').last().innerText(),invoiceTotal);
        assert.equal(await totals.innerText(),totalsBefore,'Unit invalidation preserves displayed amounts and selection');
        assert.deepEqual(requests.slice(requestsBefore).map(request=>request.action),['amend_units'],
          'No post-save review after unmount or automatic invoice reload on return');
        assert(!activity.slice(activityBefore).some(request=>/\/profitability(?:-cash-flow)?(?:\?|$)/.test(request.url())));
        assert.equal(await page.evaluate(()=>window.expenseEvents.length),expenseEventsBefore);
        await selection.locator('xpath=ancestor::tr/following-sibling::tr[1]').getByRole('button',{name:'Load line items'}).click();
        await expanded.getByText('yd',{exact:true}).waitFor();
        await expanded.getByText('$27.50',{exact:true}).waitFor();
        assert.equal(await page.evaluate(()=>window.unitEvents),eventsBefore+1,'One invalidation per settled save');
      }
    }

    // An abandoned read may still abort, without emitting a mutation notification.
    if (!await draft.isVisible()) await panel.getByText('Invoice unit corrections',{exact:true}).click();
    await draft.fill(original);
    let reviewArrived, respondReview;
    const reviewDispatched = new Promise(resolve=>{reviewArrived=resolve;});
    unitGate = {action:'review_units',arrived:reviewArrived,response:new Promise(resolve=>{respondReview=resolve;})};
    const eventsBeforeReview = await page.evaluate(()=>window.unitEvents);
    await reviewLines.click(); await reviewDispatched;
    await page.evaluate(()=>window.setFixtureConfig({company:'nextrade',canManage:true,active:false}));
    await panel.waitFor({state:'hidden'});
    assert.deepEqual(await page.evaluate(()=>{
      const last=window.unitRequestSignals.at(-1);return [last.action,last.signal.aborted];
    }),['review_units',true]);
    unitGate = null; respondReview();
    await page.evaluate(()=>window.setFixtureConfig({company:'nextrade',canManage:true,active:true}));
    await panel.waitFor();
    assert.equal(await page.evaluate(()=>window.unitEvents),eventsBeforeReview);
    const beforeAway = requests.length;
    await page.evaluate(() => window.setFixtureConfig({ company: 'nextrade', canManage: true, active: false }));
    await panel.waitFor({ state: 'detached' }); assert.equal(requests.length, beforeAway);
    await page.evaluate(() => window.setFixtureConfig({ company: 'rtm', canManage: true, active: true }));
    await page.getByText('RTM', { exact: false }).first().waitFor();
    assert.equal(await page.getByRole('button', { name: 'Invoices', exact: true }).count(), 0); assert.equal(requests.length, beforeAway);
    await page.evaluate(() => window.setFixtureConfig({ company: 'nextrade', canManage: false, active: true }));
    await page.getByRole('button', { name: 'Invoices', exact: true }).click(); await loaded();
    assert.equal(await panel.getByLabel('CSV file', { exact: true }).count(), 0);
    assert.equal(await panel.getByText('Invoice unit corrections', {exact:true}).count(),0);
    assert(await saved.getByLabel('Include invoice NT-1', { exact: true }).isDisabled());
    mode = 'failure'; await panel.getByRole('button', { name: 'Refresh invoices', exact: true }).click();
    await panel.getByRole('alert').filter({ hasText: 'Invoice storage unavailable' }).waitFor(); assert(await saved.isVisible());
    mode = 'denied'; await panel.getByRole('button', { name: 'Refresh invoices', exact: true }).click();
    await panel.getByRole('alert').filter({ hasText: 'NextTrade View permission' }).waitFor(); assert.equal(await saved.count(), 0);
    mode = 'success'; rows = []; await refresh(); await panel.getByText(/No invoices found for/).waitFor();
    assert.deepEqual(errors, []);
    fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ passed: true, requests: requests.length,
      unit_corrections: ['verified capability', 'customer and charges', 'read-only review', 'changed request clears confirmation',
        'stale-source conflict', 'atomic two-line request', 'read-back of effective units', 'cached details cleared',
        'deferred save survives navigation and date changes', 'late success and lost response invalidate once',
        'abandoned review aborts without invalidation', 'no post-unmount read-back or automatic reload',
        'invoice selection and total retained', 'manual profitability refresh', '320px and 390px layout'],
      tests: ['Nextrade-only mounted tab', 'verified hubFetch identity', 'manual date refresh', 'currency-separated tax-inclusive totals', 'pre-cutoff/void selection guards', 'explicit provisional draft selection using real backend policy', 'lazy detail and cached line items', 'selection revision and event without reload', '409/stale/503/403/empty states', 'explicit preview and confirmed import', 'real invoice CSV currency', 'large export scoped before server size limit', 'real journal scoping and parser', 'no receipts or old journal rows', 'posted status and unknown quantity', 'reimport preserves choices', 'manual pagination with partial total label', 'manage-only controls', 'desktop/mobile 1440/390/320', 'no browser errors'] }, null, 2));
    console.log('PASS Nextrade invoices fixture UI. Results/screenshots: ' + output);
  } finally { if (browser) await browser.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });

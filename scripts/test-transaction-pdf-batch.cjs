// Real PDF bytes, PDF.js and the React transaction importer. The only backend is an in-memory stub.
// Run with node scripts/test-transaction-pdf-batch.cjs. Needs Playwright, Edge or Chromium, and pdf-lib.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const tools = path.join(os.homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules');
function dependency(name) {
  try { return require.resolve(name); } catch { return require.resolve(path.join(tools, name)); }
}
const { PDFDocument, StandardFonts } = require(dependency('pdf-lib'));
const { chromium } = require(dependency('playwright'));
const { transform } = require('sucrase');

async function statement(month, mask = '7890', closing = '115.00') {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Courier);
  const page = doc.addPage([820, 620]);
  function word(text, x, y, right = false) {
    page.drawText(text, { font, size: 25 / 3, x: right ? x - text.length * 5 : x, y });
  }
  word('BUSINESS CHECKING 123456' + mask, 50, 450);
  word('Posting Date', 42, 400);
  word('Transaction Description', 134, 400);
  word('Other Credits (+)', 439, 400, true);
  word('Other Debits (-)', 598, 400, true);
  word('Balance', 749, 400, true);
  word(month + '/01/2026', 42, 380);
  word('Beginning Balance', 134, 380);
  word('100.00', 749, 380, true);
  word(month + '/03/2026', 42, 360);
  word('Incoming transfer', 134, 360);
  word('25.00', 439, 360, true);
  word('125.00', 749, 360, true);
  word(month + '/07/2026', 42, 340);
  word('Outgoing transfer', 134, 340);
  word('10.00', 598, 340, true);
  word('115.00', 749, 340, true);
  word('Ending Balance:', 42, 315);
  word(closing, 749, 315, true);
  return Buffer.from(await doc.save());
}

function bundle() {
  const sources = new Map();
  function add(file) {
    if (sources.has(file)) return;
    sources.set(file, '');
    let src = fs.readFileSync(path.join(root, file), 'utf8');
    // Load the same project PDF.js distribution via its browser build in this isolated page.
    if (file === 'src/lib/pdf-statement-browser.js') {
      src = src.replace("import('pdfjs-dist/legacy/build/pdf')", 'Promise.resolve(window.pdfjsLib)')
        .replace("import('pdfjs-dist/legacy/build/pdf.worker.entry')", "Promise.resolve('/worker.js')");
    }
    let code = transform(src, { transforms: ['jsx', 'imports'], jsxRuntime: 'classic', filePath: file }).code;
    code = code.replace(/require\(['"](\.[^'"]+)['"]\)/g, (_, request) => {
      let target = path.posix.join(path.posix.dirname(file), request);
      if (!/\.(js|jsx)$/.test(target)) target += fs.existsSync(path.join(root, target + '.jsx')) ? '.jsx' : '.js';
      if (!['src/lib/hub-fetch.js', 'src/lib/companies.js'].includes(target)) add(target);
      return 'require(' + JSON.stringify(target) + ')';
    });
    sources.set(file, JSON.stringify(file) + ':function(module,exports,require){\n' + code + '\n}');
  }
  add('src/components/StatementImport.jsx');
  return 'window.modules={' + [...sources.values()].join(',') + '};';
}

function client() {
  const account = { plaid_account_id: 'fixture-id', name: 'Demo', institution: 'Fixture', wave_business_id: 'RTM_BOOKS', mask: '7890', connection_status: 'manual' };
  window.calls = [];
  window.refreshed = [];
  window.viewed = [];
  const saved = window.saved = new Set();
  async function hubFetch(url, options) {
    if (url !== '/api/accounting/statement-import') throw Error('Unexpected API request ' + url);
    const body = JSON.parse(options.body);
    window.calls.push(body);
    if (body.action === 'targets') return Response.json({ ok: true, accounts: [account, { ...account, plaid_account_id: 'other', wave_business_id: 'other' }] });
    if (body.action === 'create_manual_account') return Response.json({ ok: true,
      account: { ...account, plaid_account_id: 'new-manual', mask: body.mask, institution: body.institution, name: body.name } });
    if (body.action !== 'import_rows') throw Error('Unexpected action ' + body.action);
    if (window.refuseNext) {
      window.refuseNext = false;
      return Response.json({ ok: false, error: 'Possible PDF/CSV overlap. Nothing saved.' }, { status: 409 });
    }
    if (window.holdNext) {
      window.holdNext = false;
      await new Promise(resolve => { window.releaseSave = resolve; });
    }
    let imported = 0;
    for (const row of body.rows) {
      const key = JSON.stringify(row);
      if (!saved.has(key)) { saved.add(key); imported++; }
    }
    if (window.loseResponse) { window.loseResponse = false; throw Error('Simulated disconnect after save'); }
    const dates = body.rows.map(r => r.date).sort();
    return Response.json({ ok: true, imported, skipped_existing: body.rows.length - imported, window: { from: dates[0], to: dates.at(-1) } });
  }
  const instances = {
    react: React,
    'src/lib/hub-fetch.js': { hubFetch },
    'src/lib/companies.js': { COMPANIES: { ktc: { id: 'KTC' }, nextrade: { id: 'NT' }, rtm: { id: 'RTM_BOOKS', label: 'RTM' } } }
  };
  function load(name) {
    if (instances[name]) return instances[name];
    const mod = { exports: {} };
    window.modules[name](mod, mod.exports, load);
    return (instances[name] = mod.exports);
  }
  window.parsePdf = async data => {
    const pages = await load('src/lib/pdf-statement-browser.js').readPdfPagesInBrowser(new Uint8Array(data).buffer);
    return load('src/lib/transaction-statement-reader.js').readTransactionStatement(pages);
  };
  const Component = load('src/components/StatementImport.jsx').default;
  const container = ReactDOM.createRoot(document.getElementById('app'));
  let counter = 0;
  window.mount = (props = {}) => ReactDOM.flushSync(() => container.render(React.createElement(Component, {
    key: ++counter, canUse: true, companyId: 'RTM_BOOKS', userProfile: { id: 'fixture-user' },
    onImported: id => window.refreshed.push(id), onViewTransactions: id => window.viewed.push(id), ...props
  })));
  window.mount();
}

async function main() {
  const origin = 'http://127.0.0.1:58882';
  const scripts = {
    '/react.js': fs.readFileSync(path.join(path.dirname(require.resolve('react/package.json')), 'umd/react.development.js')),
    '/react-dom.js': fs.readFileSync(path.join(path.dirname(require.resolve('react-dom/package.json')), 'umd/react-dom.development.js')),
    '/pdf.js': fs.readFileSync(require.resolve('pdfjs-dist/legacy/build/pdf.js')),
    '/worker.js': fs.readFileSync(require.resolve('pdfjs-dist/legacy/build/pdf.worker.js')),
    '/test.js': bundle() + '\n(' + client.toString() + ')();'
  };
  const html = '<!doctype html><meta charset="utf-8"><div id="app"></div>' +
    ['/react.js', '/react-dom.js', '/pdf.js', '/test.js'].map(url => '<script src="' + url + '"></script>').join('');
  const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
  const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_PATH || (fs.existsSync(edge) ? edge : undefined) });
  const page = await browser.newPage({ viewport: { width: 1030, height: 780 }, serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', error => { errors.push(error.message); console.error(error.message); });
  page.setDefaultTimeout(5000);
  try {
    await page.context().route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) { errors.push('Unexpected request ' + url.origin); return route.abort(); }
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: html });
      if (scripts[url.pathname]) return route.fulfill({ contentType: 'application/javascript', body: scripts[url.pathname] });
      return route.abort();
    });
    await page.goto(origin);
    const jan = await statement('01');
    const feb = await statement('02');
    const wrong = await statement('03', '1234');
    const broken = await statement('04', '7890', '200.00');
    const parse = bytes => page.evaluate(data => window.parsePdf(data), [...bytes]);
    for (const bytes of [jan, feb, wrong]) {
      const parsed = await parse(bytes);
      assert.equal(parsed.rows.length, 2, parsed.error);
      assert.equal(parsed.accountMask, bytes === wrong ? '1234' : '7890');
    }
    assert.match((await parse(broken)).error, /closing balance/i);
    console.log('PASS: real PDF.js extracts both months and rejects a bad closing balance.');
    if (process.argv.includes('--fixtures')) return;
    const file = (name, buffer) => ({ name, buffer, mimeType: 'application/pdf' });
    const picker = page.locator('input[type=file][multiple]');
    const selector = page.locator('select').filter({ has: page.locator('option[value="fixture-id"]') });
    const writes = () => page.evaluate(() => window.calls.filter(c => c.action === 'import_rows'));
    await page.getByRole('button', { name: /import/i }).first().click();
    await selector.selectOption('fixture-id');
    assert.equal(await selector.locator('option[value="other"]').count(), 0);
    await picker.setInputFiles([file('feb.pdf', feb), file('wrong.pdf', wrong), file('bad.pdf', broken), file('jan.pdf', jan), file('again.pdf', jan)]);
    const submit = page.getByRole('button', { name: /Import .*transaction/i });
    await page.getByText('again.pdf', { exact: false }).first().waitFor();
    await page.getByText('Wrong account. PDF ends in 1234.', { exact: false }).first().waitFor();
    await page.getByText(/printed closing balance/i).first().waitFor();
    await page.getByText(/Same transactions as jan.pdf/i).first().waitFor();
    await page.waitForFunction(() => [...document.querySelectorAll('button')].some(b => !b.disabled && /Import .*transaction/i.test(b.textContent)));
    await page.getByRole('button', { name: 'Preview transactions' }).first().click();
    await page.getByText('Incoming transfer', { exact: true }).first().waitFor();
    assert.equal((await writes()).length, 0);
    await submit.click();
    const view = page.getByRole('button', { name: /^View transactions$/i });
    await view.waitFor();
    const sent = await writes();
    assert(sent.every(b => b.target_plaid_account_id === 'fixture-id' && b.source_format === 'pdf' && b.statement_account_last4 === '7890'));
    assert.deepEqual(sent.flatMap(b => b.rows).map(r => r.date).sort(), ['2026-01-03', '2026-01-07', '2026-02-03', '2026-02-07']);
    assert(!JSON.stringify(sent).includes('1234567890'));
    assert((await page.evaluate(() => window.refreshed)).includes('fixture-id'));
    await view.click();
    assert.deepEqual(await page.evaluate(() => window.viewed), ['fixture-id']);
    console.log('PASS: two months imported once. Wrong account, duplicate and invalid PDFs excluded. Refresh and view callbacks received the selected account.');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => { window.loseResponse = true; window.mount({ defaultOpen: true }); });
    await selector.selectOption('fixture-id');
    await picker.setInputFiles([file('mar.pdf', await statement('03')), file('apr.pdf', await statement('04'))]);
    await submit.click();
    const retry = page.getByRole('button', { name: /Retry .*transaction/i });
    await retry.click();
    await page.waitForFunction(() => window.saved.size === 8 && ![...document.querySelectorAll('button')].some(b => /Retry .*transaction/i.test(b.textContent)));
    await view.waitFor();
    const retried = (await writes()).slice(sent.length);
    assert.deepEqual(retried.map(b => b.rows[0].date), ['2026-03-03', '2026-03-03', '2026-04-03']);
    assert(retried.every(b => b.target_plaid_account_id === 'fixture-id' && b.source_format === 'pdf'));
    console.log('PASS: failure after a write and retry leave both months saved once in the mock account.');
    await page.evaluate(() => window.mount({ defaultOpen: true }));
    await page.getByRole('button', { name: /account not in the list/i }).click();
    await page.getByPlaceholder('Bank (e.g. PNC)').fill('Synthetic');
    await page.getByPlaceholder(/Account name/).fill('Test Checking');
    await page.getByPlaceholder('Last 4 digits').fill('3456');
    await page.getByRole('button', { name: /Add account/ }).click();
    await page.waitForFunction(() => document.querySelector('[aria-label="Destination account"]').value === 'new-manual');
    const before = (await writes()).length;
    await picker.setInputFiles([file('may.pdf', await statement('05','3456')), file('jun.pdf', await statement('06','3456'))]);
    await submit.click();
    await view.waitFor();
    const fresh = (await writes()).slice(before);
    assert.equal(fresh.length, 2);
    assert(fresh.every(b => b.target_plaid_account_id === 'new-manual' && b.company_scope === 'RTM_BOOKS' && b.statement_account_last4 === '3456'));
    console.log('PASS: two months posted to the newly created manual account only.');
    await page.evaluate(() => window.mount({ defaultOpen: true }));
    await selector.selectOption('fixture-id');
    const start = (await writes()).length;
    const same = Array.from({ length: 26 }, (_, i) => file('sample-' + i + '.pdf', jan));
    await picker.setInputFiles(same);
    await page.getByText(/Select up to 25 PDFs at once/).waitFor();
    assert.equal(await submit.count(), 0);
    await picker.setInputFiles(same.slice(0,25));
    await page.getByText('25 PDFs · 1 ready · 0 saved').waitFor({ timeout: 20000 });
    assert.equal((await writes()).length, start);
    console.log('PASS: accepts 25, refuses 26, no writes while previewing.');
    await page.evaluate(() => { window.refuseNext = true; });
    await picker.setInputFiles([file('jul.pdf', await statement('07')), file('aug.pdf', await statement('08'))]);
    await submit.click();
    await view.waitFor();
    await page.getByText(/Possible PDF\/CSV overlap/).waitFor();
    assert.equal((await writes()).length, start + 2);
    await retry.click();
    await page.waitForFunction(() => !document.body.innerText.includes('Possible PDF/CSV overlap'));
    assert.deepEqual((await writes()).slice(start).map(b => b.rows[0].date), ['2026-07-03','2026-08-03','2026-07-03']);
    console.log('PASS: a refused file can be retried after other PDFs finish.');
    await page.evaluate(() => { window.holdNext = true; });
    await picker.setInputFiles([file('sep.pdf', await statement('09')), file('oct.pdf', await statement('10'))]);
    await submit.click();
    await page.waitForFunction(() => !!window.releaseSave);
    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    await page.evaluate(() => window.releaseSave());
    const resume = page.getByRole('button', { name: /Resume 2 transactions from 1 PDF/ });
    await resume.waitFor();
    assert.equal((await writes()).length, start + 4);
    await resume.click();
    await page.getByText('2 PDFs · 0 ready · 2 saved').waitFor();
    assert.deepEqual((await writes()).slice(-2).map(b => b.rows[0].date), ['2026-09-03','2026-10-03']);
    console.log('PASS: Stop finishes the in-flight save. Resume only sends the next file.');
    await page.evaluate(() => window.mount({ defaultOpen: true, canUse: false }));
    assert.equal(await page.locator('input[type=file]').count(), 0);
    assert.deepEqual(errors, []);
    console.log('PASS: no file picker without permission.');
  } catch (error) {
    console.error((await page.locator('body').innerText()).slice(0, 2400));
    throw error;
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

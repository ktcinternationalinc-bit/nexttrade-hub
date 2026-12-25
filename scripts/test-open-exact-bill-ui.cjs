// "OPEN BILL" OPENS THAT BILL (Max, 25 Dec 2026: "when i click on the bill it just takes me to the generic billing page..instead of the exact
// bill that is in question"). In a real browser at computer and phone size: the REAL Accounting, Orders and Bills screens, the REAL bills and
// order-costs routes on in-memory records, no network. The other Accounting screens are a small stand-in with the same buttons.
// Every name, number and amount is invented.
// Run: PLAYWRIGHT_MODULE_PATH=<playwright> node scripts/test-open-exact-bill-ui.cjs
//   OPEN_BILL_UI_OUTPUT = where the pictures go; OPEN_BILL_REPO = another copy of the Hub to run the same clicks on (the version before the fix)
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), http = require('node:http'), Module = require('node:module');
const assert = require('node:assert/strict');
const here = path.resolve(__dirname, '..'), repo = path.resolve(process.env.OPEN_BILL_REPO || here), req = Module.createRequire(path.join(repo, 'package.json'));
const babel = req('next/dist/compiled/babel/core'), postcss = req('postcss');
const output = process.env.OPEN_BILL_UI_OUTPUT || fs.mkdtempSync(path.join(os.tmpdir(), 'open-exact-bill-ui-'));
const read = name => fs.readFileSync(path.join(repo, name), 'utf8');
req('sucrase/register');
const fixture = require(path.join(here, '__tests__/helpers/open-bill-fixture.js')), { IDS } = fixture;

const state = { data: null, viewer: null };
const billsRoute = fixture.route(repo, state), costsRoute = fixture.orders.route(repo, state);

// ── the browser bundle: Accounting, Orders and Bills are the real ones
const REAL = ['AccountingTab', 'OrderMonitorTab', 'BillsTab'];
function cssModule(file, sheets) { // the same as the build: every class of the file gets its own name
  const names = {}, prefix = path.basename(file).replace(/\W/g, '_') + '__', keep = [];
  const root = postcss.parse(read(file));
  root.walkRules(rule => {
    if (rule.parent.type === 'atrule' && /keyframes/.test(rule.parent.name)) return;
    rule.selector = rule.selector.replace(/:global\(((?:[^()]|\([^()]*\))*)\)/g, (all, inner) => { keep.push(inner); return '\u0001' + (keep.length - 1) + '\u0002'; })
      .replace(/\.([A-Za-z_][\w-]*)/g, (all, name) => { names[name] = prefix + name; return '.' + prefix + name; }).replace(/\u0001(\d+)\u0002/g, (all, i) => keep[i]);
  });
  sheets.push(root.toString()); return 'module.exports=' + JSON.stringify(names);
}
function bundle(entry) {
  const modules = new Map(), raw = [], sheets = [];
  function visit(file) {
    if (modules.has(file)) return; modules.set(file, '');
    if (file.endsWith('.css')) { modules.set(file, cssModule(file, sheets)); return; }
    const source = read(file); raw.push(source);
    const compiled = babel.transformSync(source, { babelrc: false, configFile: false, presets: [req('next/dist/compiled/babel/preset-react')], plugins: [req('next/dist/compiled/babel/plugin-transform-modules-commonjs')] }).code;
    const dependencies = {};
    for (const m of compiled.matchAll(/require\(["']([^"']+)["']\)/g)) {
      if (!m[1].startsWith('.')) continue;
      const base = path.posix.normalize(path.posix.join(path.posix.dirname(file), m[1])), name = path.posix.basename(base);
      if (base === 'src/lib/supabase') { dependencies[m[1]] = 'fixture-auth'; continue; }
      if (base === 'src/lib/use-bank-visibility') { dependencies[m[1]] = 'fixture-visibility'; continue; }
      if (base === 'src/components/CategoryPicker') { dependencies[m[1]] = 'fixture-refresh'; continue; }
      if (file === 'src/components/AccountingTab.jsx' && base.startsWith('src/components/') && !REAL.includes(name)) { dependencies[m[1]] = 'other-screen:' + name; continue; }
      const resolved = [base, base + '.js', base + '.jsx'].find(f => fs.existsSync(path.join(repo, f)) && fs.statSync(path.join(repo, f)).isFile());
      assert(resolved, 'Missing dependency ' + base); dependencies[m[1]] = resolved; visit(resolved);
    }
    modules.set(file, 'const require=name=>load((' + JSON.stringify(dependencies) + ')[name]||name);\n' + compiled);
  }
  visit(entry);
  return { raw: raw.join('\n'), sheets, script: 'const process={env:{}};const definitions={' + [...modules].map(([name, body]) => JSON.stringify(name) + ':function(module,exports){' + body + '\n}').join(',') + '};\nconst IDS=' + JSON.stringify(IDS) + `;
    const cache={}; function load(name){if(name==='react')return React;if(name==='react-dom')return ReactDOM;
      if(name==='fixture-auth'){const none=Promise.resolve({data:[],error:null});const q=new Proxy(function(){},{get:(t,k)=>k==='then'?none.then.bind(none):()=>q});
        return {supabase:{auth:{getSession:async()=>({data:{session:{access_token:'local-fixture-only'}}})},from:()=>q,rpc:()=>q,storage:{from:()=>({createSignedUrl:async()=>({data:{signedUrl:location.origin+'/sample-bill'},error:null})})}}};}
      if(name==='fixture-visibility')return {useBankVisibility:()=>({}),refreshBankVisibility(){}};
      if(name==='fixture-refresh')return {useAccountingRefresh:()=>{}};
      if(name==='xlsx')return {}; // only the download buttons use it
      if(name.startsWith('other-screen:'))return cache[name]=cache[name]||{__esModule:true,default:other(name.slice(13)),fetchHistory:()=>new Promise(()=>{})};
      if(cache[name])return cache[name].exports;if(!definitions[name])throw Error('Missing browser module '+name);
      const m={exports:{}};cache[name]=m;definitions[name](m,m.exports);return m.exports;}
    // a stand-in for the screens this test is not about: its name, and the buttons of the bills it can open
    function other(name){return function Other(props){const [typed,setTyped]=React.useState('');
      return React.createElement('div',{'data-screen':name,style:{color:'#fff',minHeight:1600,paddingTop:300}},React.createElement('h2',null,name),React.createElement('input',{'aria-label':'typed in '+name,value:typed,onChange:e=>setTyped(e.target.value),style:{color:'#000'}}),
        props.onOpenBill&&Object.keys(IDS).map(k=>React.createElement('button',{key:k,id:'door-'+k,style:{display:'block',border:'1px solid #fff'},onClick:()=>props.onOpenBill({id:IDS[k],bill_number:window.numbers[k],title:'Sample · bill '+window.numbers[k]})},'Open bill '+k)));};}
    window.numbers={shared:'OX-501',checked:'RO-11',card:'OX-505',other:'GD-1',none:null,dup:'RO-1',voided:'VD-7',gone:'OLD-9',payroll:'HID-1'};window.told=[];
    const Accounting=load('src/components/AccountingTab.jsx').default;
    const ask=new URLSearchParams(location.search), door=ask.get('door')||'orders', boss=!ask.has('switches');
    const perms=Object.fromEntries((ask.get('switches')||'').split(',').filter(Boolean).map(k=>[k,true]));
    function App(){
      const [away,setAway]=React.useState(false);const [pick,setPick]=React.useState(null);const [late,setLate]=React.useState(ask.has('late'));window.switchesRead=()=>setLate(false);
      if(away)return React.createElement('p',{id:'home',style:{color:'#fff'}},'The home page');
      const link=ask.get('bill');
      const deep=link?{sub:'bills',bill:{id:IDS[link],bill_number:window.numbers[link]||'',title:'',fromLink:door==='link'}}:door==='feed-order'?{sub:'orders',order:{id:9102,source:'nextrade-live',release:'1002-9102',section:'bills',part:'freight'}}:{sub:door};
      const feed=door==='feed'||door==='feed-order';
      return React.createElement(React.Fragment,null,React.createElement('button',{id:'menu-bills',style:{color:'#fff'},onClick:()=>setPick({k:'bills',n:Date.now()})},'Menu: Bills'),React.createElement(Accounting,{frameSub:pick,toast:{success:m=>window.told.push(m),error:m=>window.told.push(m)},user:null,userProfile:{id:'manager',name:'Reviewer',role:boss?'super_admin':'manager'},isSuperAdmin:boss,modulePerms:late?{}:perms,permsReady:!late,
        deepLink:deep,onReturn:feed?()=>setAway(true):null,returnLabel:feed?'your work feed':'',returnNote:feed?'Check this bill.':'',frameNav:true}));}
    ReactDOM.createRoot(document.getElementById('app')).render(React.createElement(App));` };
}

async function start() {
  fs.mkdirSync(output, { recursive: true });
  const playwright = require(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
  const packed = bundle('src/components/AccountingTab.jsx');
  const tree = postcss.parse(read('src/app/globals.css')); tree.walkAtRules('import', r => r.remove());
  const base = (await postcss([req('tailwindcss')({ content: [{ raw: packed.raw, extension: 'jsx' }], theme: { extend: {} }, plugins: [] })]).process(tree, { from: undefined })).css;
  const css = [base, read('src/app/hub-look.css'), ...packed.sheets].join('\n');
  const umd = (name, file) => fs.readFileSync(path.join(path.dirname(req.resolve(name + '/package.json')), 'umd', file));
  const assets = { '/app.js': packed.script, '/style.css': css, '/react.js': umd('react', 'react.development.js'), '/react-dom.js': umd('react-dom', 'react-dom.development.js') };
  const calls = [];
  const server = http.createServer((request, response) => {
    const url = request.url.split('?')[0];
    if (assets[url]) { response.setHeader('Content-Type', url.endsWith('.css') ? 'text/css' : 'text/javascript'); return response.end(assets[url]); }
    if (url === '/sample-bill') { response.setHeader('Content-Type', 'text/html'); return response.end('<body style="font:16px sans-serif;padding:40px"><h2>Sample bill</h2><p>Invented for this test.</p></body>'); }
    if (url.startsWith('/api/')) {
      let text = ''; request.on('data', c => { text += c; });
      return request.on('end', async () => {
        const body = JSON.parse(text || '{}'); calls.push({ url, body });
        if (url === '/api/accounting/bills' && body.action === 'list' && state.wait) await state.wait;
        const ask = { json: async () => body, headers: new Map() };
        const answer = url === '/api/accounting/bills' ? await billsRoute(ask) : url === '/api/work-feed/bill-estimate' ? await costsRoute(ask) : /order-monitor|orders/.test(url) ? fixture.orders.orders(body, state) : { status: 200, body: { ok: true, rows: [] } };
        response.statusCode = answer.status || 200; response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(typeof answer.json === 'function' ? await answer.json() : answer.body));
      });
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body class="notranslate" style="background:#0a0e1a;margin:0;min-height:100vh"><main id="app" data-hub-look="black"></main><script src="/react.js"></script><script src="/react-dom.js"></script><script src="/app.js"></script></body></html>');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); const origin = 'http://127.0.0.1:' + server.address().port;
  const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
  const browser = await playwright.chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || (fs.existsSync(edge) ? edge : undefined) });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } }); page.setDefaultTimeout(15000);
  const errors = [], external = [];
  page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/status of [45]|favicon/.test(m.text())) errors.push(m.text()); });
  await page.route('**/*', route => { const u = route.request().url(); if (!u.startsWith(origin) && !u.startsWith('blob:') && !u.startsWith('data:')) { external.push(u); return route.abort(); } return route.continue(); });
  return { page, origin, calls, errors, external, stop: async () => { await browser.close(); await new Promise(r => server.close(r)); } };
}
module.exports = { start, state, fixture };

async function main() {
  const t = await start(); const { page, origin } = t; let passed = 0; const failures = [];
  const only = process.env.OPEN_BILL_ONLY ? new RegExp(process.env.OPEN_BILL_ONLY) : null;
  async function test(name, fn) {
    if (only && !only.test(name)) return;
    try { await fn(); passed++; console.log('PASS ' + name); }
    catch (e) { failures.push(name); console.error('FAIL ' + name + ': ' + String(e.message).split('\n').slice(0, 3).join(' ')); await page.screenshot({ path: path.join(output, 'failure-' + failures.length + '.png') }).catch(() => {}); }
  }
  const shot = (name, whole) => page.screenshot({ path: path.join(output, name + '.png'), fullPage: !!whole });
  const fresh = async (search, viewer) => { state.data = fixture.records(repo); state.viewer = viewer || { ...fixture.orders.reviewer(), super: true }; state.fail = null; state.missing = null; state.wait = null; await page.goto(origin + '/' + (search || '?door=orders')); };
  const rows = () => page.locator('tr[id^=bill-row-]:visible');
  const settled = () => page.waitForTimeout(700); // the page may still be moving to its place
  const inWindow = async (locator, what) => { const b = await locator.boundingBox(); const h = page.viewportSize().height; assert(b && b.y >= -1 && b.y + b.height <= h + 1, what + ' is not in the window: ' + JSON.stringify(b)); };
  // what a person must see after the click: that one bill, open, with its buttons in the window
  async function sees(id, words, buttons) {
    const row = page.locator('[id="bill-row-' + id + '"]');
    await row.waitFor(); await settled();
    assert.equal(await row.getAttribute('data-opened'), 'true', 'the bill is not open');
    assert.equal(await rows().count(), 1, 'other bills stand around it: ' + await rows().count());
    assert.match(await row.innerText(), words);
    await inWindow(row, 'the bill');
    const bar = page.getByTestId('bill-actions');
    for (const name of buttons || []) { const b = page.locator('[id="bill-row-' + id + '"], [data-testid=bill-actions]').getByRole('button', { name, exact: true }).first(); await b.waitFor(); await inWindow(b, name); }
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the page is wider than the screen');
    return bar;
  }
  const button = name => page.getByRole('button', typeof name === 'string' ? { name, exact: true } : { name });
  const line = () => page.locator('#nt-one-bill [role=status]').innerText();
  const order = async id => { await page.locator('tr', { hasText: '1002-' + id }).getByRole('button', { name: 'Open report' }).click(); await page.getByTestId('order-costs').waitFor(); };
  try {
    for (const [size, width, height] of [['computer', 1280, 900], ['phone', 390, 844]]) {
      await page.setViewportSize({ width, height });
      await test(size + ': a bill of two orders, without a release number: that bill, Edit and Validate in the window, the next step above it', async () => {
        await fresh(); await order(9102); await button(/Open bill OX-501/).scrollIntoViewIfNeeded(); await settled(); const from = await page.evaluate(() => scrollY);
        await shot(size + '-1-order'); await button(/Open bill OX-501/).click();
        await sees(IDS.shared, /Oceanex Logistics[\s\S]*OX-501/, ['Edit', 'Validate', 'Close']); await shot(size + '-2-bill');
        assert.equal(await line(), 'Bill OX-501, opened from order 1002-9102. Only this bill is shown.');
        await inWindow(page.locator('#nt-one-bill').getByText(/^What to do here: Press Edit, type 1002-9101, 1002-9102 at “Release #” and press Save\. Then press Validate/), 'the next step');
        assert.equal(await page.getByRole('searchbox').count() + await page.getByRole('heading', { name: 'Bills', exact: true }).count(), 0, 'the general page stands around the bill');
        assert.equal(await page.getByRole('button', { name: /^← Back to/ }).count(), 1, 'one Back button, not two');
        // Back: the same order, where the person was
        await button('← Back to order 1002-9102').click(); await page.getByTestId('order-costs').waitFor(); await settled();
        assert.equal(await page.evaluate(() => scrollY), from); await inWindow(button(/Open bill OX-501/), 'the button that was pressed');
      });
      await test(size + ': the same bill again, then another one; and Edit saves on that bill without losing it', async () => {
        await fresh('?door=feed-order'); await page.getByTestId('order-costs').waitFor();
        for (let i = 0; i < 2; i++) { await button(/Open bill OX-501/).click(); await sees(IDS.shared, /OX-501/, ['Edit', 'Validate']); await button('← Back to order 1002-9102').click(); }
        await button(/Open bill OX-501/).click(); await sees(IDS.shared, /OX-501/, ['Edit']); await button('Edit').click();
        const box = page.getByPlaceholder(/Release #/).first(); await box.fill('1002-9101, 1002-9102'); await shot(size + '-3-edit'); await button('Save').first().click();
        await page.waitForFunction(() => window.told.some(x => /^Bill saved/.test(x))); await sees(IDS.shared, /1002-9101/, ['Validate', 'Edit']);
        assert.equal(state.data.vendor_bills.find(b => b.id === IDS.shared).release_number, '1002-9101, 1002-9102');
        await button('← Back to order 1002-9102').click(); await button('← Back to your work feed').click(); await page.locator('#home').waitFor();
      });
      await test(size + ': a bill that is checked and paid', async () => {
        await fresh(); await order(9101); await button(/Open bill RO-11/).first().click();
        await sees(IDS.checked, /RO-11[\s\S]*PAID/i, ['Edit', 'History']); await shot(size + '-4-checked-paid');
        assert.equal(await button('Validate').count(), 0);
      });
      await test(size + ': a bill that only needs its checks opens with the checks, and any other bill of the order opens too', async () => {
        await fresh(); await order(9111); await button(/Open bill OX-505/).click();
        await sees(IDS.card, /OX-505/, ['Edit', 'Validate']); await page.getByText(/^Validate: Oceanex Logistics/).waitFor(); await shot(size + '-5-checks');
        await fresh(); await order(9101); await page.getByTestId('order-costs').getByRole('button', { name: 'GD-1' }).click(); await sees(IDS.other, /GD-1/, ['Edit']);
        assert.equal(await line(), 'Bill GD-1, opened from order 1002-9101. Only this bill is shown.');
      });
      await test(size + ': a bill that is gone: one sentence with its number, and the whole list only when asked', async () => {
        await fresh(); await order(9102); await button(/Open bill OX-501/).waitFor();
        state.data.vendor_bills.find(b => b.id === IDS.shared).record_status = 'deleted'; await button(/Open bill OX-501/).click();
        await page.getByText('Bill OX-501 cannot be shown. It was deleted, or you do not have access to it.', { exact: true }).waitFor(); await settled(); await shot(size + '-6-gone'); assert.equal(await page.getByText(/What to do here/).count(), 0, 'a next step on a bill that is not there');
        assert.equal(await rows().count(), 0); assert.equal(await page.locator('table:visible').count(), 0); assert.equal(await page.getByRole('searchbox').count(), 0);
        await button('Show all bills').click(); await page.getByRole('searchbox').waitFor(); await page.getByText(/^\d+ bills$/).first().waitFor(); assert.equal(await page.locator('#nt-one-bill').count(), 0);
        await button('← Back to order 1002-9102').click(); await page.getByTestId('order-costs').waitFor();
      });
      await test(size + ': a void bill says so and is shown', async () => {
        await fresh(); await order(9102); await button(/Open bill OX-501/).waitFor();
        state.data.vendor_bills.find(b => b.id === IDS.shared).record_status = 'void'; await button(/Open bill OX-501/).click();
        await sees(IDS.shared, /OX-501/, ['History']); assert.equal(await line(), 'Bill OX-501 is void. It is kept for the record only.'); await shot(size + '-7-void');
      });
      await test(size + ': while the bills are read, and when reading them fails: the bill is named, never the general page', async () => {
        await fresh(); await order(9102); let go; state.wait = new Promise(r => { go = r; }); await button(/Open bill OX-501/).click();
        await page.getByText('Bill OX-501 is opening…').waitFor(); await shot(size + '-8-opening'); assert.equal(await page.getByRole('searchbox').count() + await page.locator('table:visible').count(), 0);
        assert.equal(await page.getByText(/Working…|Reading…/).count(), 0, 'it says a document is being read, and only the list is');
        state.fail = 'vendor_bills'; go(); await page.getByText('Bill OX-501 is not open yet. Press “Try again”.').waitFor(); await shot(size + '-9-failed'); assert.equal(await page.locator('table:visible').count(), 0);
        state.fail = null; await button('Try again').click(); await sees(IDS.shared, /OX-501/, ['Edit', 'Validate']);
      });
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const [door, name] of [['waiting', 'Waiting for me'], ['profitability', 'Profitability (product · customer · invoice)'], ['profitability_cash_flow', 'Profitability & Cash Flow'], ['profitability_merged', 'Profitability (new · try-out)'], ['wires', 'Wires'], ['rtm_wires', 'RTM Wires']]) {
      await test('door ' + door + ': the exact bill, also one without a number and one whose number begins others, and Back to ' + name, async () => {
        await fresh('?door=' + door);
        for (const [k, words] of [['shared', /OX-501/], ['none', /Sample Yard Services/], ['dup', /RO-1\b/], ['voided', /VD-7/]]) {
          await page.locator('#door-' + k).click(); await sees(IDS[k], words, ['History']); await button('← Back to ' + name).click(); await page.locator('#door-' + k).waitFor();
        }
        await page.locator('#door-payroll').click(); await page.getByText('Bill HID-1 cannot be shown. It was deleted, or you do not have access to it.', { exact: true }).waitFor(); assert.equal(await rows().count(), 0);
      });
    }
    await test('the work feed and a link from the warehouse open the exact bill', async () => {
      await fresh('?door=feed&bill=shared'); await sees(IDS.shared, /OX-501/, ['Edit', 'Validate']); assert.equal(await line(), 'Bill OX-501, opened from your work feed. Only this bill is shown.');
      await button('← Back to your work feed').click(); await page.locator('#home').waitFor();
      await fresh('?door=link&bill=none'); await sees(IDS.none, /Sample Yard Services/, ['Edit']); assert.equal(await line(), 'The bill of Sample Yard Services, opened from a link from the warehouse. Only this bill is shown.');
    });
    await test('without access to Bills: the bill is named and the reason is said', async () => {
      const search = '?door=link&bill=shared&switches=accounting.view,accounting.clickbooks.access,wires.view'; await fresh(search, { 'accounting.view': true });
      await page.getByText('Bill OX-501 cannot be shown: you do not have access to Bills.').waitFor(); assert.equal(await rows().count(), 0); await shot('no-access');
      await fresh('?door=link&bill=shared&switches=accounting.wavehub.access'); await page.getByText('Bill OX-501 cannot be shown: you do not have access to Bills.').waitFor(); await shot('no-access-other-hub');
      await fresh('?door=link&bill=shared&switches=none'); await page.getByText('Bill OX-501 cannot be shown: you do not have access to Bills.').waitFor(); await page.getByText('Accounting is locked for your account.').waitFor(); await shot('no-access-accounting');
    });
    await test('“Bills” in the menu is the whole list again, and a copy made from the bill is the bill on the screen', async () => {
      await fresh('?door=waiting'); await page.locator('#door-shared').click(); await sees(IDS.shared, /OX-501/, ['Edit']);
      await page.locator('#menu-bills').click(); await page.getByRole('searchbox').waitFor(); assert.equal(await page.locator('#nt-one-bill').count(), 0); await page.getByText(/^\d+ bills$/).first().waitFor();
      await fresh('?door=waiting'); await page.locator('#door-shared').click(); await sees(IDS.shared, /OX-501/, ['Duplicate']); await button('Duplicate').click();
      await page.evaluate(() => { window.said = []; new MutationObserver(() => window.said.push(document.querySelector('#nt-one-bill [role=status]')?.innerText || '')).observe(document.body, { childList: true, subtree: true, characterData: true }); });
      await page.getByPlaceholder('Bill # *').first().fill('OX-777'); await button('Save').first().click(); await page.getByText('Bill OX-777', { exact: false }).first().waitFor(); await settled();
      assert.equal(await rows().count(), 1); assert.match(await rows().first().innerText(), /OX-777/); await shot('copy');
      assert.deepEqual((await page.evaluate(() => window.said)).filter(x => /cannot be shown|is not open yet/.test(x)), [], 'the new copy was called deleted while the list was read again');
    });
    const toWires = (event, detail) => page.evaluate(([e, d]) => window.dispatchEvent(new CustomEvent(e, { detail: d })), [event, detail]);
    const wire = { payee: 'NextTrade Industries', bill_ids: [IDS.shared] };
    await test('the whole list says nothing about reading a document while the list is read', async () => {
      await fresh('?door=waiting'); let go; state.wait = new Promise(r => { go = r; }); await page.locator('#menu-bills').click(); await page.getByRole('searchbox').waitFor(); await settled();
      assert.equal(await page.getByText(/Working…|Reading…/).count(), 0); go(); await page.getByText(/^\d+ bills$/).first().waitFor();
    });
    await test('the bill, then Wires to pay it: Back is that bill, Back again is the order, as it was left', async () => {
      await fresh(); await order(9102); await button(/Open bill OX-501/).click(); await sees(IDS.shared, /OX-501/, ['Edit']);
      await toWires('hub-open-nextrade-wire', wire); await page.locator('[data-screen=WiresTab]').waitFor();
      await button('← Back to Bills').click(); await sees(IDS.shared, /OX-501/, ['Edit']); assert.equal(await line(), 'Bill OX-501, opened from order 1002-9102. Only this bill is shown.');
      await button('← Back to order 1002-9102').click(); await page.getByTestId('order-costs').waitFor(); assert.equal(await page.locator('#nt-one-bill').count(), 0);
    });
    await test('the whole list again: “Bills” in the menu after a visit to Wires, straight from Wires and after Back', async () => {
      for (const back of [false, true]) {
        await fresh('?door=waiting'); await page.locator('#door-shared').click(); await sees(IDS.shared, /OX-501/, ['Edit']);
        await toWires('hub-open-nextrade-wire', wire); await page.locator('[data-screen=WiresTab]').waitFor();
        if (back) { await button('← Back to Bills').click(); await sees(IDS.shared, /OX-501/, ['Edit']); }
        await page.locator('#menu-bills').click(); await page.getByRole('searchbox').waitFor({ timeout: 5000 }); await page.getByText(/^\d+ bills$/).first().waitFor(); assert.equal(await page.locator('#nt-one-bill').count(), 0);
      }
    });
    await test('the way back to an order is not offered again after “Bills” in the menu and a visit to Wires', async () => {
      await fresh(); await order(9102); await button(/Open bill OX-501/).click(); await sees(IDS.shared, /OX-501/, ['Edit']); await page.locator('#menu-bills').click(); await page.getByRole('searchbox').waitFor();
      assert.equal(await button(/^← Back to/).count(), 0); await toWires('hub-open-nextrade-wire', wire); await page.locator('[data-screen=WiresTab]').waitFor();
      await button('← Back to Bills').click(); await page.getByRole('searchbox').waitFor(); await settled(); assert.equal(await button(/^← Back to/).count(), 0, 'the order is offered again');
    });
    await test('the whole list stays after “Show all bills”, a visit to Wires and Back', async () => {
      await fresh('?door=waiting'); await page.locator('#door-shared').click(); await sees(IDS.shared, /OX-501/, ['Edit']); await button('Show all bills').click(); await page.getByRole('searchbox').waitFor();
      await toWires('hub-open-nextrade-wire', wire); await page.locator('[data-screen=WiresTab]').waitFor(); await button('← Back to Bills').click(); await page.getByRole('searchbox').waitFor(); assert.equal(await page.locator('#nt-one-bill').count(), 0);
    });
    await test('the warehouse check of a wire is not under one bill', async () => {
      await fresh('?door=waiting'); await page.locator('#door-shared').click(); await sees(IDS.shared, /OX-501/, ['Edit']);
      await toWires('hub-open-nextrade-wire', wire); await page.locator('[data-screen=WiresTab]').waitFor();
      await toWires('hub-open-warehouse-check', { wire_id: 'w1', seq: 7 }); await button('← Back to this wire').waitFor(); await settled(); assert.equal(await page.locator('#nt-one-bill').count(), 0);
    });
    await test('the bill is alone and Back can be pressed, also when Bills was full screen with a tool open', async () => {
      await fresh('?door=waiting'); await page.locator('#menu-bills').click(); await page.getByRole('searchbox').waitFor(); await page.locator('[data-box=tools]').click(); await page.getByRole('button', { name: /^Rules|price rules/i }).first().click(); await button(/Full screen/).click();
      await toWires('hub-open-nextrade-wire', wire); await page.locator('[data-screen=WiresTab]').waitFor(); await page.locator('#door-shared').click(); await sees(IDS.shared, /OX-501/, ['Edit']);
      assert.equal(await page.locator('[data-box]').count(), 0, 'the boxes stand above the bill'); assert.equal(await page.locator('[data-maximized=true]').count(), 0); await button('← Back to Wires').click(); await page.locator('[data-screen=WiresTab]:visible').waitFor();
    });
    await test('the switches of this person are still being read: “is opening…”, never “no access”', async () => {
      for (const switches of ['accounting.view,accounting.clickbooks.access,bills.view,bills.manage', 'accounting.view']) {
        await fresh('?door=link&bill=shared&late=1&switches=' + switches); await page.getByText('Bill OX-501 is opening…').waitFor({ timeout: 5000 }); assert.equal(await page.getByText(/do not have access|is locked/).count(), 0);
        await page.evaluate(() => window.switchesRead()); if (switches.includes('bills.view')) { await sees(IDS.shared, /OX-501/); } else { await page.getByText('Bill OX-501 cannot be shown: you do not have access to Bills.').waitFor(); }
      }
    });
    await test('a bill deleted from its own screen: the sentence, not the general page', async () => {
      await fresh('?door=waiting'); await page.locator('#door-shared').click(); await sees(IDS.shared, /OX-501/, ['Delete']); await button('Delete').click();
      await page.locator('textarea:visible, input[placeholder*=hy]:visible').last().fill('Entered twice'); await button(/Delete it/).click();
      await page.getByText('Bill OX-501 cannot be shown. It was deleted, or you do not have access to it.', { exact: true }).waitFor(); assert.equal(await rows().count(), 0);
    });
    for (const width of [320, 768, 1024]) await test('width ' + width + ': the order, the bill and the way back fit', async () => {
      await page.setViewportSize({ width, height: 900 }); await fresh('?door=feed-order'); await page.getByTestId('order-costs').waitFor(); await button(/Open bill OX-501/).click(); await sees(IDS.shared, /OX-501/, ['Edit', 'Validate']); await shot('width-' + width);
    });
  } finally { await t.stop(); }
  await test('no browser error and no request outside', async () => { assert.deepEqual(t.errors, []); assert.deepEqual(t.external, []); });
  console.log(passed + ' passed; ' + failures.length + ' failed. Pictures: ' + output); process.exitCode = failures.length ? 1 : 0;
}
if (require.main === module) main().catch(e => { console.error(e); process.exitCode = 1; });

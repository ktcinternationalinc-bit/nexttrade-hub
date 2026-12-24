// Actual WorkFeed, mapping panel, helpers, hubFetch and CSS. Unrelated entry,
// assignment and activity panels are transparent placeholders. No real network.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), http = require('node:http');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const repo = path.resolve(__dirname, '..'), req = createRequire(path.join(repo, 'package.json'));
const babel = req('next/dist/compiled/babel/core');
const output = process.env.WORK_FEED_UI_QA_OUTPUT || fs.mkdtempSync(path.join(os.tmpdir(), 'work-feed-inbound-ui-'));
const source = 'nextrade-live', user = 'fixture-user';
const orderKey = 'order_no_invoice:' + source + ':921:1002-9991';
const orderType = 'order_no_invoice';
const ordersPermissions = { 'accounting.clickbooks.access': true, 'orders.monitor': true, 'invoices.create': true };
const orderTarget = { kind: 'order', id: 921, source, release: '1002-9991' };
function ordersFixture() {
  return { ok: true, source, taskKeys: [orderType], resolved: [],
    tasks: [{ key: orderKey, title: 'Release 1002-9991', issue: 'Release 1002-9991 shipped with a draft invoice.',
      steps: ['Open the existing draft.'], target: orderTarget }] };
}
const billId = '10000000-0000-4000-8000-000000000001', lineId = '20000000-0000-4000-8000-000000000001';
const secondBill = '10000000-0000-4000-8000-000000000002';
const clone = x => JSON.parse(JSON.stringify(x));
const read = name => fs.readFileSync(path.join(repo, name), 'utf8');
const permissions = Object.fromEntries(['accounting.clickbooks.access', 'pnl.view', 'pnl.view_margin', 'pnl.view_revenue',
  'accounting.view_totals', 'bills.weight_check.view', 'pnl.edit_costs', 'bills.manage', 'bills.weight_check.validate', 'Treasury'].map(p => [p, true]));
function task(id, historical = false) {
  const group = historical ? 'inbound_bill_backfill' : 'inbound_bill_missing';
  return { key: `${group}:${source}:${id}`, group, state: 'bill_not_linked', priority: 'high', tier: 'mapping',
    title: 'Inbound receipt ' + id, issue: 'Inbound receipt ' + id + ': candidate bill needs a confirmed load allocation.',
    steps: ['Review the candidate bill and original scan-in pounds.', 'Save the allocation only after checking its evidence.'],
    amount: '$8.00 estimated', receipt: { id, source, date: historical ? '2026-05-20' : '2026-06-01' },
    target: { kind: 'inbound_cost_mapping', source, receipt_id: id, candidate_bill_ids: [billId] } };
}
function feedFixture() {
  return { ok: true, installed: true, setup_needed: false, unavailable: false, stale: false, read_complete: true,
    scope_invalidated: false, source, tier: 'mapping', read_only: false,
    scope: { user_id: user, key: 'user|history|payroll', history_floor: null, payroll_excluded: false, tier: 'mapping', subject_id: null },
    receipt_coverage: { population: 'stored_receipts_only', count: 3, assessed: 2, cannot_assess: 1, newest_stored_at: '2026-12-01T09:30:00.000Z',
      oldest_stored_at: '2026-11-25T10:00:00.000Z', stored_at_known_for_all: true, is_warehouse_watermark: false },
    snapshot: { id: 'fixture-snapshot', source, scope_key: 'user|history|payroll', read_started_at: '2026-12-03T15:00:00Z',
      read_finished_at: '2026-12-03T15:00:01Z', receipt_population: 'stored_receipts_only', warehouse_read: false, as_of_snapshot: true },
    receipt_population: 'stored_receipts_only', warehouse_read: false, tasks: [task('r1')], backfill: [task('old1', true)],
    skipped: [{ source, receipt_id: 'unknown', state: 'cannot_assess', reason: 'incomplete_candidate_search' }],
    coverage: [], verified_receipt_keys: [source + '|r1'], resolvable_receipt_keys: [], candidate_search_complete: false };
}
function coveredReceipt(state = 'needs_review') {
  return { key: source + '|r1', source, receipt_id: 'r1', receipt_version: 7, receipt_hash: 'original-warehouse-scan-in',
    state, can_resolve: true, review_required: state === 'needs_review', source_scanned_weight_lb: 400,
    covered_weight_lb: 400, remaining_estimate_weight_lb: 0, remaining_estimate_cents: 0 };
}
function mappingFixture() {
  const bill = { id: billId, vendor_name: 'Fixture Carrier', bill_number: 'F-14488', bill_date: '2026-06-01',
    validation_status: 'pending', currency: 'USD', record_status: 'active', disputed: false };
  const line = { id: lineId, bill_id: billId, amount: 400, description: 'Inbound freight - original scan-in pounds',
    line_kind: 'charge', bill, eligible: true, snapshot: { bill_id: billId, line_id: lineId, amount: 400 }, mapping: null };
  const receipt = { id: 'r1', source, state: 'present', read_complete: true, is_draf: 0, reference_number: '80222971',
    receipt_date: '2026-06-01', version_no: 7, content_hash: 'original-warehouse-scan-in', warehouse: { id: 'w1', name: 'Houston USA' },
    log_count: 4, logs: [
      { id: 'sold', weight: 100, is_scan_out: 1, out_count: 1, out_order_id: 'order1', out_release_number: '1002-1159', out_status: 'shipped', out_shipped_date: '2026-06-24', out_in_house: 0, out_draft: 0 },
      { id: 'stock', weight: 200, is_scan_out: 0, out_count: 0 },
      { id: 'internal', weight: 50, is_scan_out: 1, out_count: 1, out_order_id: 'house1', out_release_number: 'IH-10', out_status: 'shipped', out_shipped_date: '2026-06-20', out_in_house: 1, out_draft: 0 },
      { id: 'unknown', weight: 50, is_scan_out: 1, out_count: 2 },
    ] };
  const other = { ...clone(receipt), id: 'r2', reference_number: '80222972' };
  return { ok: true, installed: true, source, can_manage: true, from: '2026-01-01', to: '2026-12-03',
    lines: [line, { ...clone(line), id: 'line2', bill_id: secondBill, bill: { ...bill, id: secondBill, bill_number: 'OTHER' }, description: 'Not a candidate bill' }],
    receipts: [other, receipt], receipt_population: 'stored_receipts_only', warehouse_read: false };
}
function bundle() {
  const modules = new Map(), css = [];
  const placeholders = new Set(['src/components/WorkAssignmentsPanel.jsx', 'src/components/CostEntryForm.jsx', 'src/components/WorkFeedActivity.jsx']);
  function visit(file) {
    if (modules.has(file)) return; modules.set(file, '');
    if (placeholders.has(file)) { modules.set(file, 'exports.default=function(){return null}'); return; }
    if (file.endsWith('.module.css')) {
      const body = read(file); css.push(body);
      modules.set(file, 'module.exports=' + JSON.stringify(Object.fromEntries([...body.matchAll(/\.([a-zA-Z][\w-]*)/g)].map(m => [m[1], m[1]])))); return;
    }
    const compiled = babel.transformSync(read(file), { babelrc: false, configFile: false,
      presets: [req('next/dist/compiled/babel/preset-react')], plugins: [req('next/dist/compiled/babel/plugin-transform-modules-commonjs')] }).code;
    const dependencies = {};
    for (const m of compiled.matchAll(/require\(["']([^"']+)["']\)/g)) {
      if (!m[1].startsWith('.')) continue;
      const base = path.posix.normalize(path.posix.join(path.posix.dirname(file), m[1]));
      if (base === 'src/lib/supabase') { dependencies[m[1]] = 'fixture-auth'; continue; }
      const resolved = [base, base + '.js', base + '.jsx'].find(f => fs.existsSync(path.join(repo, f)));
      assert(resolved, 'Missing dependency ' + base); dependencies[m[1]] = resolved; visit(resolved);
    }
    modules.set(file, 'const require=name=>load((' + JSON.stringify(dependencies) + ')[name]||name);\n' + compiled);
  }
  visit('src/components/WorkFeed.jsx');
  return { css: css.join('\n'), script: 'const definitions={' + [...modules].map(([name, body]) => JSON.stringify(name) + ':function(module,exports){' + body + '\n}').join(',') + '};\n' + `
    const cache={}; function load(name){if(name==='react')return React;if(name==='lucide-react')return LucideReact;
      if(name==='fixture-auth')return {supabase:{auth:{getSession:async()=>({data:{session:{access_token:'local-fixture-only'}}})}}};
      if(cache[name])return cache[name].exports;if(!definitions[name])throw Error('Missing browser module '+name);
      const m={exports:{}};cache[name]=m;definitions[name](m,m.exports);return m.exports;}
    window.billLinks=[];window.changeEvents=0;window.addEventListener('nt-ktc-expenses-changed',()=>window.changeEvents++);
    function App(){const shipping=location.search==='?shipping';
      const [perms,setPerms]=React.useState(shipping?${JSON.stringify({...ordersPermissions,'orders.manage':true,'bills.view':true})}:${JSON.stringify(permissions)});
      const [invoiceStatus,setStatus]=React.useState({ok:true,n:1});const [visible,setVisible]=React.useState(true);
      const [order,setOrder]=React.useState(null);const [backN,setBackN]=React.useState(0);
      const [shippingReview,setShippingReview]=React.useState(null);
      window.setFixturePerms=setPerms;window.setFixtureInvoicesStatus=setStatus;window.setFixtureVisible=setVisible;
      if(order)return React.createElement('button',{onClick:()=>{setOrder(null);setBackN(value=>value+1);}},'Back from '+order.kind+' '+order.id);
      return visible?React.createElement(load('src/components/WorkFeed.jsx').default,{
        userProfile:{id:'${user}',role:shipping?'manager':'staff'},modulePerms:perms,isSuperAdmin:false,
        invoices:[{id:'invoice1',order_number:'EG-1',customer_name:'Fixture customer',total_pending_bank:100}],invoicesStatus:invoiceStatus,
        backN,shippingReview,onReviewHandled:()=>setShippingReview(null),
        onOpen:(target,context)=>{window.billLinks.push({target,context});if(context.shippingReview)setShippingReview(context.shippingReview);
          if(target.kind==='order'||context.shippingReview)setOrder(target);}}):null;}
    ReactDOM.createRoot(document.getElementById('app')).render(React.createElement(App));` };
}
async function main() {
  fs.mkdirSync(output, { recursive: true }); console.log('Artifacts: ' + output);
  const playwright = process.env.PLAYWRIGHT_MODULE_PATH ? require(process.env.PLAYWRIGHT_MODULE_PATH) : req('playwright');
  const packed = bundle();
  const tree = req('postcss').parse(read('src/app/globals.css')); tree.walkAtRules('import', r => r.remove());
  const css = (await req('postcss')([req('tailwindcss')({ content: [{ raw: read('src/components/WorkFeed.jsx') + read('src/components/BillEstimateWarnings.jsx'), extension: 'jsx' }], theme: { extend: {} }, plugins: [] })]).process(tree, { from: undefined })).css;
  const assets = { '/app.js': packed.script, '/style.css': css + '\n' + packed.css,
    '/react.js': fs.readFileSync(path.join(path.dirname(req.resolve('react/package.json')), 'umd/react.development.js')),
    '/react-dom.js': fs.readFileSync(path.join(path.dirname(req.resolve('react-dom/package.json')), 'umd/react-dom.development.js')),
    '/lucide.js': fs.readFileSync(path.join(path.dirname(req.resolve('lucide-react/package.json')), 'dist/umd/lucide-react.js')) };
  const server = http.createServer((request, response) => {
    if (assets[request.url]) { response.setHeader('Content-Type', request.url.endsWith('.css') ? 'text/css' : 'text/javascript'); return response.end(assets[request.url]); }
    response.setHeader('Content-Type', 'text/html; charset=utf-8'); response.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><main id="app"></main><script src="/react.js"></script><script>window.react=React</script><script src="/react-dom.js"></script><script src="/lucide.js"></script><script src="/app.js"></script></body></html>');
  });
  let browser, releaseSave, releaseBills, releaseOrders; const requests = [], results = [], failures = [], errors = [], external = [];
  try {
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const origin = 'http://127.0.0.1:' + server.address().port;
    const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
    browser = await playwright.chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || (fs.existsSync(edge) ? edge : undefined) });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } }); page.setDefaultTimeout(6000);
    page.on('pageerror', e => errors.push(e.message));
    let feed = feedFixture(), mapping = mappingFixture(), mode = 'ok', billFailure = false, holdBills = false;
    let orders = ordersFixture(), holdOrders = false;
    let differences = [];
    await page.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== origin) { external.push(request.url()); return route.abort('blockedbyclient'); }
      if (!url.pathname.startsWith('/api/')) return route.continue();
      const body = request.postData() ? request.postDataJSON() : {};
      requests.push({ path: url.pathname, body, authorization: request.headers().authorization });
      if (url.pathname === '/api/work-feed/assignments') {
        // Shipping warnings are personal, even when the reviewer has no assigned bill tasks.
        const owned = page.url().endsWith('?shipping') ? [] : ['invoice_bank', 'inbound_bill_missing', 'inbound_bill_backfill', 'bill_validate', orderType];
        const tasks = Object.fromEntries(owned.map(key => [key, { primary: user, backup: 'other-person' }]));
        return route.fulfill({ json: { ok: true, tasks, names: {} } });
      }
      if (url.pathname === '/api/work-feed/corrected') return route.fulfill({ json: { ok: true, claims: [] } });
      if (url.pathname === '/api/work-feed/bill-estimate') {
        if (body.action === 'mark_seen') differences = differences.filter(w => w.key !== body.key || w.fingerprint !== body.fingerprint);
        return route.fulfill({ json: { ok: true, ready: true, open: differences } });
      }
      if (url.pathname === '/api/work-feed/team') return route.fulfill({ json: url.searchParams.has('user')
        ? { access: { any: true, canBills: true, canInvoices: true, canInbound: true, perms: { bills: true }, orderKeys: [orderType] } }
        : { people: [{ id: 'other-person', name: 'Other person' }] } });
      if (url.pathname === '/api/accounting/order-monitor' && body.action === 'work_feed') {
        if (holdOrders) await new Promise(resolve => { releaseOrders = resolve; });
        return route.fulfill({ status: orders.status || 200, json: clone(orders) });
      }
      if (url.pathname === '/api/accounting/bills') {
        if (holdBills) await new Promise(resolve => { releaseBills = resolve; });
        return route.fulfill({ status: billFailure ? 503 : 200, json: billFailure ? { ok: false, error: 'Bills unavailable fixture' } : { ok: true, bills: [] } });
      }
      if (url.pathname === '/api/work-feed/inbound-bills') return route.fulfill({ status: feed.status || 200, json: clone(feed) });
      if (url.pathname === '/api/accounting/inbound-cost-mappings') {
        if (mode === 'uninstalled') return route.fulfill({ status: 503, json: { ok: false, installed: false } });
        if (mode === 'denied') return route.fulfill({ status: 403, json: { ok: false, error: 'Permission denied fixture' } });
        if (body.action === 'save') {
          if (mode === 'hold') await new Promise(r => { releaseSave = r; });
          if (mode === 'conflict') return route.fulfill({ status: 409, json: { ok: false, error: 'Mapping changed by another user. Refresh mappings.' } });
          return route.fulfill({ json: { ok: true, source, can_manage: true,
            version: { id: 'version1', revision: body.revision + 1, source, bill_id: billId, bill_line_id: body.bill_line_id }, parts: body.parts } });
        }
        return route.fulfill({ json: clone(mapping) });
      }
      return route.fulfill({ status: 500, json: { ok: false, error: 'Unexpected fixture API: ' + url.pathname } });
    });
    async function test(name, fn) {
      try { await fn(); results.push(name); console.log('PASS ' + name); }
      catch (e) { failures.push({ name, error: e.stack }); console.error('FAIL ' + name + ': ' + e.message); await page.screenshot({ path: path.join(output, 'failure-' + failures.length + '.png'), fullPage: true }); }
    }
    const mappingRequests = () => requests.filter(r => r.path.endsWith('/inbound-cost-mappings'));
    const feedRequests = () => requests.filter(r => r.path.endsWith('/inbound-bills'));
    const panel = () => page.getByRole('region', { name: 'Inbound trucking allocations', exact: true });
    const review = () => page.getByRole('button', { name: 'Review cost mapping', exact: true }).first();
    const teamSelect = () => page.getByLabel('View work feed for');
    const refreshFeed = async () => { await page.getByRole('button', { name: /^↻ Refresh$/ }).click(); await page.waitForTimeout(180); };
    // Work feed tidy-up (Max 5 Dec): every group starts as one CLOSED heading (opening it reads nothing), so the journeys below open the
    // groups first, as the person would. The tile buttons are matched with ^ because an opened Older loads group heading also says "Older loads".
    const openGroups = async () => { await page.locator('[data-feed-group-toggle]').first().waitFor(); const closed = page.locator('[data-feed-group-toggle][aria-expanded="false"]'); for (let i = 0; i < 20 && await closed.count(); i++) await closed.first().click(); };
    const reset = async () => { mode = 'ok'; billFailure = false; holdBills = false; feed = feedFixture(); mapping = mappingFixture(); orders = ordersFixture(); holdOrders = false; requests.length = 0; await page.goto(origin); await openGroups(); await review().waitFor(); await page.waitForTimeout(80); };
    const open = async () => { await review().click(); await panel().waitFor(); };
    const refresh = async () => { await page.getByRole('button', { name: 'Refresh mappings', exact: true }).click(); await page.getByRole('status').filter({ hasText: 'Mappings refreshed.' }).waitFor(); };
    const line = () => page.getByRole('button', { name: /F-14488.*Inbound freight/ });
    const reason = () => page.locator('label').filter({ hasText: /^Reason for this version/ }).locator('textarea');
    const receipt = () => page.locator('label').filter({ hasText: /^Receipt 1/ }).locator('select');
    const save = () => page.getByRole('button', { name: 'Save allocation', exact: true });
    const draft = async () => { await line().click(); await page.getByRole('button', { name: 'Add receipt', exact: true }).click(); await receipt().selectOption('r1'); await page.getByLabel('Allocated USD 1', { exact: true }).fill('400.00'); await reason().fill('Verified current original load weights'); };
    const noFetch = async action => { const n = requests.length; await action(); await page.waitForTimeout(100); assert.equal(requests.length, n); };
    await reset();
    await test('daily inbound first even when invoice is assigned; backfill separate count', async () => {
      assert.match(await page.locator('[data-feed-item]').first().getAttribute('data-feed-item'), /^inbound_bill_missing/);
      assert.match(await page.getByRole('button', { name: /^Older loads/ }).innerText(), /1/);
      assert.match(await page.getByTestId('inbound-coverage-notice').innerText(), /1 stored load could not be checked and is not in this list: load unknown \(the search for its bill could not be completed\)/);
      await noFetch(() => page.locator('[data-feed-fold="details:inbound-coverage"]').click()); // the sentence now sits behind ▸ Details
      assert.match(await page.getByTestId('inbound-coverage-line').innerText(), /Checked the 3 warehouse loads stored in the Hub; the newest stored copy is from 1 Dec 2026, 09:30 UTC/);
      assert.equal(feedRequests().length, 1); assert.equal(feedRequests()[0].body.feed_for, undefined);
    });
    await test('historical lane is separate and browsing lanes causes no reads', async () => {
      await noFetch(async () => { await page.getByRole('button', { name: /^Older loads/ }).click(); await openGroups(); assert.equal(await page.locator('[data-feed-item^="inbound_bill_backfill"]').count(), 1); await page.getByRole('button', { name: /To do/ }).click(); });
    });
    await test('keyboard open/close focuses actual panel and makes no request', async () => {
      await review().focus(); await noFetch(() => page.keyboard.press('Enter'));
      assert.equal(await page.getByRole('heading', { name: 'Inbound trucking allocations', exact: true }).evaluate(n => n === document.activeElement), true);
      assert.match(await page.getByTestId('inbound-mapping-focus').innerText(), /r1/);
      await noFetch(() => page.keyboard.press('Escape')); assert.equal(await panel().count(), 0);
      assert.equal(await review().evaluate(n => n === document.activeElement), true);
    });
    await test('Refresh mappings only; candidate filter and selected receipt remain local', async () => {
      await open(); await refresh(); assert.equal(mappingRequests().length, 1);
      assert.equal(await page.getByRole('button', { name: /OTHER.*Not a candidate/ }).count(), 0);
      await noFetch(async () => { await page.getByLabel('Candidate bills only').uncheck(); assert.equal(await page.getByRole('button', { name: /OTHER.*Not a candidate/ }).count(), 1); await page.getByLabel('Candidate bills only').check(); await draft(); });
      assert.equal(await receipt().inputValue(), 'r1'); assert.match(await receipt().locator('option').nth(1).innerText(), /Work feed load/);
      assert.match(await panel().innerText(), /Unvalidated cost evidence \/ Not payable/);
      assert.equal(await panel().getByRole('button', { name: /wire|pay bill|validate bill/i }).count(), 0);
    });
    await test('Hide cannot discard draft; close and bill navigation require confirmation', async () => {
      assert.equal(await page.getByRole('button', { name: /Hide/ }).isDisabled(), true);
      page.once('dialog', d => d.dismiss()); await page.getByRole('button', { name: 'Close inbound cost mappings', exact: true }).click(); assert.equal(await panel().count(), 1);
      page.once('dialog', d => d.dismiss()); await page.getByRole('button', { name: 'Bill', exact: true }).click(); assert.equal(await page.evaluate(() => window.billLinks.length), 0);
      page.once('dialog', d => d.accept()); await page.getByRole('button', { name: 'Bill', exact: true }).click();
      const links = await page.evaluate(() => window.billLinks); assert.equal(links[0].target.id, billId); assert.equal(links[0].target.bill_number, 'F-14488');
    });
    await test('actual team selector locked while editor open; cancelled close preserves draft, accepted close unlocks', async () => {
      await reset(); assert.equal(await teamSelect().isEnabled(), true); await open();
      assert.equal(await teamSelect().isDisabled(), true); await refresh(); await draft();
      assert.equal(await teamSelect().isDisabled(), true);
      page.once('dialog', d => d.dismiss()); await page.getByRole('button', { name: 'Close inbound cost mappings', exact: true }).click();
      assert.equal(await teamSelect().isDisabled(), true); assert.equal(await reason().inputValue(), 'Verified current original load weights');
      page.once('dialog', d => d.accept()); await page.getByRole('button', { name: 'Close inbound cost mappings', exact: true }).click();
      const n = feedRequests().length;
      await teamSelect().selectOption('other-person'); assert.equal(await teamSelect().isEnabled(), true); await page.waitForTimeout(150);
      assert.equal(await panel().count(), 0); assert.equal(feedRequests().length, n + 1); assert.equal(feedRequests().at(-1).body.feed_for, 'other-person');
    });
    await test('explicit save sends source snapshot revision and marks stale once without reads', async () => {
      await reset(); await open(); await refresh(); await draft();
      const reads = feedRequests().length, n = mappingRequests().length;
      await save().click(); await page.getByRole('status').filter({ hasText: 'Mapping saved' }).waitFor();
      const payload = mappingRequests().at(-1).body;
      assert.equal(payload.action, 'save'); assert.equal(payload.source, source); assert.equal(payload.revision, 0);
      assert.equal(payload.bill_snapshot.line_id, lineId); assert.equal(payload.parts[0].amount_cents, 40000);
      assert.equal(payload.parts[0].covered_weight_lb, 400); assert.equal(payload.parts[0].receipt_hash, 'original-warehouse-scan-in');
      assert.equal(await page.evaluate(() => window.changeEvents), 1); assert.equal(feedRequests().length, reads); assert.equal(mappingRequests().length, n + 1);
      assert.equal(await save().isDisabled(), true); assert.match(await page.getByTestId('inbound-coverage-notice').innerText(), /nothing was marked resolved/);
    });
    await test('saving does not resolve; explicit feed refresh with complete unreviewed coverage resolves', async () => {
      await page.getByRole('button', { name: 'Close inbound cost mappings', exact: true }).click(); assert.equal(await review().isDisabled(), true);
      feed.tasks = []; feed.resolvable_receipt_keys = [source + '|r1']; feed.coverage = [coveredReceipt()];
      await refreshFeed(); await page.getByRole('button', { name: /Resolved/ }).click();
      assert.match(await page.locator('#app').innerText(), /Inbound receipt r1/); assert.equal(await page.evaluate(() => window.changeEvents), 1);
    });
    await test('409 preserves draft, marks stale, reports no false success and no automatic retry', async () => {
      await reset(); await open(); await refresh(); await draft(); mode = 'conflict'; const n = requests.length;
      await save().click(); await page.getByRole('alert').filter({ hasText: 'another user' }).waitFor();
      assert.equal(await reason().inputValue(), 'Verified current original load weights'); assert.equal(await receipt().inputValue(), 'r1');
      assert.equal(await save().isDisabled(), true); assert.equal(requests.length, n + 1); assert.equal(await page.evaluate(() => window.changeEvents), 1);
      assert.equal(await page.getByRole('status').filter({ hasText: 'Mapping saved' }).count(), 0);
    });
    for (const kind of ['uninstalled', 'denied']) await test(kind + ' mapping response cannot save or resolve', async () => {
      await reset(); await open(); mode = kind; await page.getByRole('button', { name: 'Refresh mappings', exact: true }).click(); await page.getByRole('alert').waitFor();
      assert.equal(await save().count(), 0); assert.equal(await page.evaluate(() => window.changeEvents), 0); assert.equal(mappingRequests().length, 1);
    });
    await test('read-only response can inspect but cannot create allocation', async () => {
      await reset(); mapping.can_manage = false; await open(); await refresh(); await line().click();
      assert.equal(await page.getByRole('button', { name: 'Add receipt', exact: true }).isDisabled(), true);
      assert.equal(await save().isDisabled(), true); assert.match(await panel().innerText(), /Read-only access/);
    });
    for (const kind of ['skipped', 'failed', 'sourcechanged']) await test(kind + ' work feed never moves task to resolved', async () => {
      await reset(); feed.tasks = []; feed.resolvable_receipt_keys = [source + '|r1']; feed.coverage = [coveredReceipt('covered')];
      if (kind === 'skipped') feed.skipped.push({ source, receipt_id: 'r1', state: 'cannot_assess' });
      if (kind === 'failed') { feed.ok = false; feed.status = 503; }
      if (kind === 'sourcechanged') feed.source = 'nextrade-staging';
      await refreshFeed(); await page.getByRole('button', { name: /Resolved/ }).click();
      assert.match(await page.locator('#app').innerText(), /Nothing resolved yet/);
    });
    for (const kind of ['incomplete_read', 'missing_read_complete', 'cannot_resolve', 'missing_can_resolve']) await test(kind + ' never resolves in actual feed', async () => {
      await reset(); feed.tasks = []; feed.resolvable_receipt_keys = [source + '|r1']; feed.coverage = [coveredReceipt('covered')];
      if (kind === 'incomplete_read') feed.read_complete = false;
      if (kind === 'missing_read_complete') delete feed.read_complete;
      if (kind === 'cannot_resolve') feed.coverage[0].can_resolve = false;
      if (kind === 'missing_can_resolve') delete feed.coverage[0].can_resolve;
      await refreshFeed(); assert.equal(await review().isDisabled(), true);
      await page.getByRole('button', { name: /Resolved/ }).click(); assert.match(await page.locator('#app').innerText(), /Nothing resolved yet/);
    });
    await test('scope-invalidated503 clears historic editor, cached task and prior resolved history', async () => {
      await reset(); feed.tasks = []; feed.resolvable_receipt_keys = [source + '|r1']; feed.coverage = [coveredReceipt()];
      await refreshFeed(); assert.match(await page.getByRole('button', { name: /Resolved/ }).innerText(), /1/);
      await page.getByRole('button', { name: /^Older loads/ }).click(); await openGroups(); await open(); await refresh(); await draft();
      feed = { ok: false, status: 503, installed: null, unavailable: true, stale: true, scope_invalidated: true,
        source: null, scope: null, snapshot: null, tasks: [], backfill: [], skipped: [], coverage: [], verified_receipt_keys: [], resolvable_receipt_keys: [], error: 'Work feed unavailable. Refresh access.' };
      await refreshFeed(); assert.equal(await panel().count(), 0); assert.equal(await teamSelect().isEnabled(), true);
      assert.equal(await page.locator('[data-feed-item^="inbound_bill_"]').count(), 0);
      assert.match(await page.getByRole('button', { name: /^Older loads/ }).innerText(), /0/);
      await page.getByRole('button', { name: /Resolved/ }).click(); assert.match(await page.locator('#app').innerText(), /Nothing resolved yet/);
      await page.getByRole('button', { name: /To do/ }).click(); assert.equal(await review().count(), 0);
    });
    await test('warehouse source mismatch inside focused panel fails closed', async () => {
      await reset(); mapping.source = 'nextrade-staging'; await open(); await page.getByRole('button', { name: 'Refresh mappings', exact: true }).click();
      await page.getByRole('alert').filter({ hasText: 'source changed' }).waitFor(); assert.equal(await line().count(), 0);
    });
    await test('permission loss removes editor and the list with dollars immediately; assignments cannot restore access', async () => {
      await reset(); await open(); const n = feedRequests().length; holdBills = true; releaseBills = null;
      await page.evaluate(p => window.setFixturePerms(p), { ...permissions, 'bills.weight_check.validate': false });
      await page.waitForTimeout(160); assert.equal(await panel().count(), 0); assert.equal(await review().count(), 0);
      assert.equal(feedRequests().length, n + 1); assert.equal(feedRequests().at(-1).body.feed_for, undefined); // asked again at the dollar-free level
      assert(!/\$8\.00 estimated/.test(await page.locator('#app').innerText()));
      assert.equal(await page.locator('[data-feed-item^="inbound_bill_"]').count(), 0); assert.match(await page.getByRole('button', { name: /To do/ }).innerText(), /1/);
      holdBills = false; if (releaseBills) releaseBills();
    });
    await test('team feed is asked read only for that person; a personal-shaped answer is refused and the editor never opens', async () => {
      await reset(); const n = feedRequests().length;
      await teamSelect().selectOption('other-person'); await page.waitForTimeout(180);
      assert.equal(feedRequests().length, n + 1); assert.equal(feedRequests().at(-1).body.feed_for, 'other-person');
      // the fixture answered as the viewer's own feed (not read only, no subject): nothing of it is shown
      assert.equal(await page.locator('[data-feed-item^="inbound_bill_"]').count(), 0); assert.equal(await review().count(), 0); assert.equal(await panel().count(), 0);
      assert(!/\$8\.00 estimated/.test(await page.locator('#app').innerText()));
      // a proper read-only answer for that person: the load is listed, with no way into the editor
      const teamTask = { ...task('r1'), read_only: true };
      feed = { ...feedFixture(), read_only: true, scope: { ...feedFixture().scope, subject_id: 'other-person', key: 'viewer|other-person|mapping' }, tasks: [teamTask], backfill: [] };
      await refreshFeed();
      assert.equal(feedRequests().at(-1).body.feed_for, 'other-person');
      assert.equal(await page.locator('[data-feed-item^="inbound_bill_missing"]').count(), 1); assert.equal(await review().count(), 0); assert.equal(await panel().count(), 0);
      assert.equal(mappingRequests().length, 0);
    });
    await test('a missing revenue row is the default ON: the valid editor-level list stays; an explicit OFF removes it', async () => {
      await reset(); const unset = { ...permissions }; delete unset['pnl.view_revenue'];
      await page.evaluate(p => window.setFixturePerms(p), unset); await page.waitForTimeout(200);
      assert.equal(await page.locator('[data-feed-item^="inbound_bill_missing"]').count(), 1); assert.equal(await review().isEnabled(), true);
      assert.match(await page.locator('#app').innerText(), /\$8\.00 estimated/);
      await refreshFeed(); assert.equal(await page.locator('[data-feed-item^="inbound_bill_missing"]').count(), 1); assert.equal(await review().isEnabled(), true);
      await open(); assert.equal(await panel().count(), 1); await page.keyboard.press('Escape');
      await page.evaluate(p => window.setFixturePerms(p), { ...permissions, 'pnl.view_revenue': false }); await page.waitForTimeout(200);
      assert.equal(await page.locator('[data-feed-item^="inbound_bill_"]').count(), 0); assert.equal(await review().count(), 0);
    });
    await test('a failed refresh that names a narrower scope drops the list with dollars before the browser permissions catch up', async () => {
      const failed = extra => ({ ok: false, status: 503, installed: null, unavailable: true, stale: true, read_complete: false, snapshot: null, tier: null, read_only: false,
        tasks: [], backfill: [], skipped: [], coverage: [], verified_receipt_keys: [], resolvable_receipt_keys: [], totals: null, error: 'Inbound bill evidence could not be verified. No resolution was confirmed.', ...extra });
      // same verified scope: an ordinary outage keeps the list, marked not refreshed, and the editor stays closed
      await reset(); feed = failed({ scope_invalidated: false, source, scope: feedFixture().scope }); await refreshFeed();
      assert.equal(await page.locator('[data-feed-item^="inbound_bill_missing"]').count(), 1); assert.equal(await review().isDisabled(), true);
      // the margin switch was taken away on the server; the read fails; the browser still holds all eight switches
      await reset(); assert.match(await page.locator('#app').innerText(), /\$8\.00 estimated/);
      feed = failed({ scope_invalidated: false, source, scope: { ...feedFixture().scope, tier: 'intake', key: 'user|history|payroll|intake' } }); await refreshFeed();
      assert.equal(await page.locator('[data-feed-item^="inbound_bill_"]').count(), 0); assert.equal(await review().count(), 0); assert.equal(await panel().count(), 0);
      assert(!/\$8\.00 estimated|1002-1159/.test(await page.locator('#app').innerText()));
      assert.match(await page.getByRole('button', { name: /^Older loads/ }).innerText(), /0/);
      // same switches, but a bill became payroll since the list was read: the failure names another key and the list goes
      await reset(); feed = failed({ scope_invalidated: false, source, scope: { ...feedFixture().scope, key: 'user|history|payroll-rows-changed' } }); await refreshFeed();
      assert.equal(await page.locator('[data-feed-item^="inbound_bill_"]').count(), 0); assert.equal(await review().count(), 0);
      assert(!/\$8\.00 estimated/.test(await page.locator('#app').innerText()));
      await reset(); await open(); feed = failed({ scope_invalidated: false, source, scope: { ...feedFixture().scope, key: 'user|history|payroll-rows-changed' } });
      await refreshFeed(); assert.equal(await panel().count(), 0); assert.equal(await review().count(), 0);
      // the route answered with a failure that names no scope at all: nothing is kept either
      await reset(); feed = failed({ scope_invalidated: false, source: null, scope: null }); await refreshFeed();
      assert.equal(await page.locator('[data-feed-item^="inbound_bill_"]').count(), 0); assert.equal(await review().count(), 0);
      // an open editor on that list is closed with it
      await reset(); await open(); feed = failed({ scope_invalidated: false, source, scope: { ...feedFixture().scope, tier: 'intake', key: 'user|history|payroll|intake' } });
      await refreshFeed(); assert.equal(await panel().count(), 0); assert.equal(await review().count(), 0);
    });
    await test('bill and invoice failure notices retain existing unavailable semantics', async () => {
      await reset(); billFailure = true; await page.evaluate(() => window.setFixtureInvoicesStatus({ ok: false, n: 2 })); await refreshFeed();
      assert.match(await page.locator('#app').innerText(), /Bills unavailable fixture/); assert.equal(await page.getByTestId('feed-invoices-unavailable').count(), 1);
      assert.equal(await page.locator('[data-feed-item="invoice_bank:invoice1"]').count(), 1);
    });
    await test('pending save blocks close; parent unmount emits one uncertain-change event only', async () => {
      await reset(); await open(); await refresh(); await draft(); mode = 'hold'; releaseSave = null;
      await save().click(); await page.waitForFunction(() => document.querySelector('[aria-label="Close inbound cost mappings"]').disabled);
      assert.equal(await page.getByRole('button', { name: /Hide/ }).isDisabled(), true);
      assert.equal(await teamSelect().isDisabled(), true);
      await page.evaluate(() => window.setFixtureVisible(false)); await page.waitForTimeout(100);
      assert.equal(await page.evaluate(() => window.changeEvents), 1); if (releaseSave) releaseSave(); await page.waitForTimeout(100);
      assert.equal(await page.evaluate(() => window.changeEvents), 1); assert.equal(mappingRequests().length, 2);
    });
    await test('scope invalidation during pending save purges editor and never restores restricted cached tasks', async () => {
      await reset(); await open(); await refresh(); await draft(); mode = 'hold'; releaseSave = null;
      await save().click(); await page.waitForFunction(() => document.querySelector('[aria-label="Close inbound cost mappings"]').disabled);
      feed = { ok: false, status: 503, installed: null, scope_invalidated: true, source: null, scope: null,
        error: 'Scope could not be verified.', tasks: [], backfill: [], coverage: [], verified_receipt_keys: [], resolvable_receipt_keys: [] };
      await refreshFeed(); assert.equal(await panel().count(), 0); assert.equal(await review().count(), 0);
      assert.equal(await page.evaluate(() => window.changeEvents), 1);
      if (releaseSave) releaseSave(); await page.waitForTimeout(120);
      assert.equal(await review().count(), 0); assert.equal(await page.evaluate(() => window.changeEvents), 1);
      assert.match(await page.getByRole('button', { name: /Resolved/ }).innerText(), /0/);
      assert.match(await page.getByRole('button', { name: /^Older loads/ }).innerText(), /0/);
    });
    for (const width of [1440, 390, 320]) await test(width + 'px actual feed/editor fits viewport with reachable controls', async () => {
      await page.setViewportSize({ width, height: 1000 }); await reset(); await open(); await refresh(); await draft();
      const overflow = await page.evaluate(() => ({ viewport: innerWidth, width: document.documentElement.scrollWidth,
        controls: [...document.querySelectorAll('input,select,textarea,button')].filter(n => n.getClientRects().length).map(n => ({ text: n.getAttribute('aria-label') || n.textContent, rect: n.getBoundingClientRect().toJSON() })).filter(x => x.rect.left < -1 || x.rect.right > innerWidth + 1) }));
      assert.ok(overflow.width <= width + 1, JSON.stringify(overflow)); assert.deepEqual(overflow.controls, []);
      await page.screenshot({ path: path.join(output, 'feed-mapping-' + width + '.png'), fullPage: true });
    });
    const openOrderGroup = async () => {
      const toggle = page.locator('[data-feed-group-toggle="' + orderType + '"]');
      await toggle.waitFor();
      if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
    };
    await test('slow Orders leaves the existing feed usable and Back waits for the same release to be verified', async () => {
      await page.setViewportSize({ width: 1440, height: 1000 });
      await reset();
      holdOrders = true;
      await page.evaluate(switches => window.setFixturePerms(switches), { ...permissions, ...ordersPermissions });
      await page.getByText('Checking Warehouse orders…', { exact: true }).waitFor();
      await page.locator('[data-feed-item="invoice_bank:invoice1"]').waitFor();
      assert.equal(await page.locator('[data-feed-item="' + orderKey + '"]').count(), 0);
      assert.equal(typeof releaseOrders, 'function');
      holdOrders = false;
      releaseOrders();
      await openOrderGroup();
      const order = page.locator('[data-feed-item="' + orderKey + '"]');
      await order.getByRole('button', { name: 'Go resolve →' }).click();
      assert.deepEqual(await page.evaluate(() => window.billLinks.at(-1).target), orderTarget);
      orders = { ...ordersFixture(), tasks: [], resolved: [orderKey] };
      await page.getByRole('button', { name: 'Back from order 921' }).click();
      await page.getByTestId('feed-back-resolved').waitFor();
      const reread = requests.filter(entry => entry.body.action === 'work_feed').at(-1);
      assert(reread.body.checks.includes(orderKey));
      assert.equal(reread.authorization, 'Bearer local-fixture-only');
    });
    await test('a Warehouse outage stays unverified until a later successful check', async () => {
      await reset();
      await page.evaluate(switches => window.setFixturePerms(switches), { ...permissions, ...ordersPermissions });
      await openOrderGroup();
      const order = page.locator('[data-feed-item="' + orderKey + '"]');
      await order.getByRole('button', { name: 'Go resolve →' }).click();
      orders = { ok: false, status: 503 };
      await page.getByRole('button', { name: 'Back from order 921' }).click();
      await page.getByTestId('feed-back-unverified').waitFor();
      assert.equal(await page.getByTestId('feed-back-resolved').count(), 0);
      orders = { ...ordersFixture(), tasks: [], resolved: [orderKey] };
      await refreshFeed();
      await page.getByRole('button', { name: /Resolved/ }).click();
      await page.getByText('Release 1002-9991', { exact: true }).waitFor();
      assert(requests.filter(entry => entry.body.action === 'work_feed').at(-1).body.checks.includes(orderKey));
    });
    await test('an order that disappears without confirmation is unverified, and team cards are read-only', async () => {
      await reset();
      await page.evaluate(switches => window.setFixturePerms(switches), { ...permissions, ...ordersPermissions });
      await openOrderGroup();
      const order = page.locator('[data-feed-item="' + orderKey + '"]');
      await order.getByRole('button', { name: 'Go resolve →' }).click();
      orders = { ...ordersFixture(), tasks: [] };
      await page.getByRole('button', { name: 'Back from order 921' }).click();
      await page.getByTestId('feed-back-unverified').waitFor();
      assert.equal(await page.getByTestId('feed-back-resolved').count(), 0);
      orders = ordersFixture();
      await teamSelect().selectOption('other-person');
      await openOrderGroup();
      await order.waitFor();
      assert.equal(await order.getByRole('button', { name: 'Go resolve →' }).count(), 0);
      assert.equal(requests.filter(entry => entry.body.action === 'work_feed').at(-1).body.feed_for, 'other-person');
    });
    const bill = { id: billId, number: '34224', vendor: 'Sample Trucking' };
    const warning = { key: 'sample:10021156:trucking', fingerprint: 'first', reviewable: true, partLabel: 'Trucker',
      release: '1002-1156', vendor: bill.vendor, shipDate: '2026-06-30', estimateSource: 'Warehouse', estimateCents: 185000,
      typedCents: 2012100, billCents: null, billStatus: 'no_document', bills: [bill], billLinks: [bill],
      differences: [{ kind: 'typed_vs_estimate', cents: 1827100 }] };
    const orderOnly = { ...warning, key: 'sample:10029991:freight', fingerprint: 'other', partLabel: 'Freight forwarder',
      release: orderTarget.release, billStatus: 'none', bills: [], billLinks: [], order: { id: orderTarget.id, source, release: orderTarget.release } };
    const marks = () => requests.filter(r => r.body.action === 'mark_seen');
    const lastTarget = () => page.evaluate(() => window.billLinks.at(-1).target);
    const back = () => page.getByRole('button', { name: /^Back from/ }).click();
    const warningRow = page.getByTestId('bill-estimate-warning').filter({ hasText: warning.release });
    await test('shipping difference opens the exact bill and returns to the same warning after reordering, with explicit save only', async () => {
      // Reload moves the chosen release below the fold. Position-based navigation would land on the wrong row.
      differences = [warning, orderOnly, ...Array.from({ length: 14 }, (_, i) => ({
        ...orderOnly, key: 'other-' + i, fingerprint: 'other-' + i, release: '1002-' + (4000 + i), order: null,
      }))];
      await page.goto(origin + '/?shipping');
      await warningRow.screenshot({ path: path.join(output, 'shipping-warning.png') });
      await warningRow.getByText(/The tentative amount/).click();
      assert.deepEqual(await lastTarget(), { kind: 'bill', id: billId, title: 'Bill 34224', bill_number: '34224', section: 'bill_validate' });
      differences.reverse();
      await back();
      const input = warningRow.getByLabel('Reason');
      await input.waitFor();
      assert(await input.evaluate(el => el === document.activeElement));
      assert(await warningRow.evaluate(el => el.getBoundingClientRect().top >= 0 && el.getBoundingClientRect().bottom <= innerHeight));
      assert.equal(marks().length, 0);
      const save = warningRow.getByRole('button', { name: /Save.*mark seen/ });
      assert(await save.isDisabled());
      await input.fill('Checked the trucker charge');
      await warningRow.getByRole('button', { name: /^Open bill 34224/ }).press('Enter');
      await back();
      assert.equal(await input.inputValue(), 'Checked the trucker charge');
      assert.equal(marks().length, 0);
      await save.click();
      await warningRow.waitFor({ state: 'detached' });
      assert.deepEqual(marks().map(r => r.body), [{ user_id: user, action: 'mark_seen', key: warning.key, fingerprint: 'first', reason: 'Checked the trucker charge' }]);
      await page.getByRole('button', { name: /^Open order for Release/ }).press('Enter');
      assert.deepEqual(await lastTarget(), orderTarget);
      await back();
      await page.getByLabel('Reason').waitFor();
      assert.equal(marks().length, 1);
    });
    await test('same-number bills are separate choices and changed facts do not reopen a draft', async () => {
      const other = { ...bill, id: secondBill };
      differences = [{ ...warning, billLinks: [bill, other], bills: [bill, other] }];
      await page.goto(origin + '/?shipping');
      await warningRow.getByRole('button', { name: 'Mark seen…' }).click();
      await warningRow.getByLabel('Reason').fill('Old amount');
      await warningRow.getByRole('button', { name: /Open bill 34224.*2 of 2/ }).click();
      assert.equal((await lastTarget()).id, secondBill);
      differences[0].fingerprint = 'revised';
      await back();
      await page.getByText(/changed. Review them again/).waitFor();
      assert.equal(await warningRow.getByLabel('Reason').count(), 0);
      await warningRow.getByRole('button', { name: /Open bill 34224.*1 of 2/ }).press('Enter');
      assert.equal((await lastTarget()).id, billId);
      differences = [];
      await back();
      await page.getByText(/is no longer open/).waitFor();
      assert.equal(marks().length, 1);
    });
    await test('shipping review respects current Bills access and fits a phone', async () => {
      differences = [{ ...warning, order: { id: 922, source, release: warning.release } }, orderOnly];
      await page.setViewportSize({ width: 390, height: 840 });
      await page.goto(origin + '/?shipping');
      const openBill = page.getByRole('button', { name: /^Open bill 34224/ });
      await openBill.waitFor();
      assert(await openBill.evaluate(el => el.getBoundingClientRect().right <= innerWidth));
      await page.getByTestId('bill-estimate-warnings').screenshot({ path: path.join(output, 'shipping-phone.png') });
      await page.evaluate(p => window.setFixturePerms(p), { ...ordersPermissions, 'orders.manage': true });
      await openBill.waitFor({ state: 'detached' });
      assert.equal(await page.getByRole('button', { name: /^Open order for Release/ }).count(), 2);
      await teamSelect().selectOption('other-person');
      await page.getByTestId('bill-estimate-warnings').waitFor({ state: 'detached' });
    });
    await test('no reports, payments, validations, external requests or browser errors', async () => {
      assert.equal(requests.some(r => /profitability-cash-flow|wire|payment|validate/.test(r.path)), false);
      assert.deepEqual(external, []); assert.deepEqual(errors, []);
    });
  } finally {
    if (releaseSave) releaseSave(); if (releaseBills) releaseBills(); if (releaseOrders) releaseOrders(); if (browser) await browser.close(); await new Promise(r => server.close(r));
    fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ results, failures, errors, external, requests }, null, 2));
  }
  console.log(`${results.length} passed; ${failures.length} failed. Artifacts: ${output}`); process.exitCode = failures.length ? 1 : 0;
}
main().catch(e => { console.error(e); process.exitCode = 1; });

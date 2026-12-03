// Synthetic inputs only. SQL runs in disposable, in-memory PostgreSQL (PGlite).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const babel = require('next/dist/compiled/babel/core');
function load(file, dependencies = {}) {
  const code = babel.transformSync(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), {
    babelrc: false, configFile: false,
    plugins: [require('next/dist/compiled/babel/plugin-transform-modules-commonjs')],
  }).code;
  const exports = {};
  new Function('require', 'exports', code)(name => dependencies[name] || require(name), exports);
  return exports;
}
const parser = load('src/lib/nextrade-invoice-import.js');
const server = load('src/lib/nextrade-invoices-server.js', { './nextrade-invoice-import': parser, './profitability': load('src/lib/profitability.js'),
  './nextrade-invoice-evidence': load('src/lib/nextrade-invoice-evidence.js') });
const history = load('src/lib/visibility-window-server.js', { './visibility-window': load('src/lib/visibility-window.js') });
const permissions = load('src/lib/server-permissions.js', {
  './permission-aliases.js': load('src/lib/permission-aliases.js'),
  './bank-visibility.js': { authorizeBankVisibility: () => { throw new Error('Unexpected bank access'); }, BankVisibilityError: Error },
  './work-feed-tasks.js': { COST_ENTRY_PERMISSION: 'pnl.record_costs' },
});
const business = parser.NEXTRADE_WAVE_SOURCE;
const actor = '11111111-1111-4111-8111-111111111111';
const header = 'Invoice Number,Invoice Date,Customer,Currency,Status,Subtotal,Tax,Total,Description,Line Amount,Line ID';
function csv(number = 'NT 1', status = 'SENT', date = '2026-06-01', amount = 100, currency = 'USD') {
  return header + '\n' + [number, date, 'Acme', currency, status, amount, 5, amount + 5, 'Paper', amount, 'A'].join(',');
}
const ledger = [
  'Transaction ID,Transaction Date,Account Name,Transaction Description,Transaction Line Description,Debit Amount (Two Column Approach),Credit Amount (Two Column Approach),Customer,Invoice Number,Account Group,Account Type',
  '1,2026-06-01,Sales,Acme invoice,Paper,,100,Acme,NT 1,Income,Income',
  '1,2026-06-01,Sales Tax Payable,Acme invoice,Tax,,5,Acme,NT 1,Liability,Sales Tax',
  '1,2026-06-01,Accounts Receivable,Acme invoice,,105,,Acme,NT 1,Asset,System Receivable Invoice',
].join('\n');
const input = (text = csv()) => ({ csv_text: text, filename: 'synthetic.csv', source_business_id: business,
  confirmed_company_name: 'Nextrade LLC', ledger_currency: 'USD' });
function invoice(text = csv()) {
  const parsed = server.parseNextradeInvoiceRequest(input(text));
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.invoices.length, 1);
  return parsed.invoices[0];
}
let count = 0;
async function test(name, fn) { await fn(); console.log('PASS ' + name); count++; }
const rejectsStatus = (fn, status) => assert.rejects(fn, e => e.status === status);

async function apiTests() {
  let access = { view: true, manage: true }, calls = [], result = { data: [], error: null };
  let caller = { userId: actor };
  let windowResult = { data: [] }, windowReads = 0;
  const db = {
    from(table) {
      if (table === 'app_settings') {
        windowReads++;
        const q = { select: () => q, or: () => q, eq: () => q, limit: async () => windowResult };
        return q;
      }
      assert.equal(table, 'nextrade_sales_invoices'); calls.push(['from', table]);
      const query = {};
      for (const method of ['select', 'eq', 'gte', 'lte', 'order', 'in']) query[method] = (...args) => { calls.push([method, ...args]); return query; };
      query.range = async (...args) => { calls.push(['range', ...args]); return result; };
      query.maybeSingle = async () => result;
      return query;
    },
    async rpc(name, args) { calls.push(['rpc', name, args]); return result; },
  };
  const route = load('src/app/api/accounting/nextrade-invoices/route.js', {
    'next/server': { NextResponse: { json: (data, options) => Response.json(data, options) } },
    '@supabase/supabase-js': { createClient: () => db },
    '../../../../lib/verified-caller': { verifiedCaller: async () => caller },
    '../../../../lib/server-permissions': { loadUserPermissions: async () => access,
      userHasPermission: (ctx, key) => ctx[key.split('.').at(-1)] === true },
    '../../../../lib/nextrade-invoices-server': server,
    '../../../../lib/visibility-window-server': history,
  });
  const originalUrl = process.env.NEXT_PUBLIC_SUPABASE_URL, originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://synthetic.invalid';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'synthetic-not-a-secret';
  const request = body => new Request('http://localhost/api/accounting/nextrade-invoices', { method: 'POST', body: JSON.stringify(body) });
  async function post(body, status = 200) {
    const response = await route.POST(request(body));
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    return data;
  }
  try {
    await test('unit review is available only to a verified super administrator with NextTrade manage access', async () => {
      const review = { action: 'review_units', amendments: [], actor, floor: null };
      const list = { action: 'list', from: '2026-06-01', to: '2026-06-30' };
      const priorAccess = access;
      assert.equal((await post(list)).can_amend_units, false);
      await post(review, 403);
      access = { view: true, manage: false, isSuperAdmin: true };
      await post(review, 403);
      access = { view: true, manage: true, isSuperAdmin: true };
      assert.equal((await post(list)).can_amend_units, true);
      await post(review, 400);
      assert.equal(calls.filter(call => call[0] === 'rpc').length, 0);
      access = priorAccess; calls = [];
    });
    await test('unit amendments use the verified super admin, server floor and one batch RPC', async () => {
      const body = { action: 'amend_units', amendments: [{ invoice_id: actor }], actor: business, floor: '2099-01-01' };
      await post(body, 403);
      const previousAccess = access, previousResult = result;
      access = { ...access, isSuperAdmin: true };
      result = { data: { inserted: 1, amendment_ids: [actor] } };
      const saved = await post(body);
      assert.equal(saved.inserted, 1);
      assert.deepEqual(calls.at(-1), ['rpc', 'hub_amend_nextrade_cost_units', {
        p_actor: actor, p_floor: null, p_amendments: body.amendments }]);
      result = { error: { message: 'NT_UNIT_ACTIVE_MATCH' } };
      await post(body, 409);
      result = previousResult; access = previousAccess; calls = [];
    });
    await test('real parser preserves uppercase SENT/POSTED and canonical 64-hex hashes', () => {
      assert.equal(invoice().status, 'SENT'); assert.equal(invoice(ledger).status, 'POSTED');
      assert.match(invoice().source_hash, /^[0-9a-f]{64}$/);
      assert.equal(invoice(ledger).source_key, invoice().source_key);
      assert.equal(invoice(ledger).subtotal, 100);
    });
    await test('strict source identity, confirmation, currency and filename validation', () => {
      for (const bad of [{ source_business_id: actor }, { confirmed_company_name: 'KTC' }, { filename: '../x.csv' }, { ledger_currency: 'GBP' }]) {
        assert.throws(() => server.parseNextradeInvoiceRequest({ ...input(), ...bad }), e => e.status === 400);
      }
      assert(server.parseNextradeInvoiceRequest({ ...input(ledger), ledger_currency: undefined }).errors.length);
    });
    await test('request streaming and CSV caps reject before parsing, with actionable errors', async () => {
      const large = 'x'.repeat(server.NEXTRADE_INVOICE_LIMITS.request_bytes + 1);
      await rejectsStatus(() => server.readNextradeInvoiceRequest(new Request('http://localhost', { method: 'POST', body: large })), 413);
      await rejectsStatus(() => server.readNextradeInvoiceRequest(new Request('http://localhost', { method: 'POST', body: '{}', headers: { 'content-length': String(large.length) } })), 413);
      assert.throws(() => server.parseNextradeInvoiceRequest(input('x'.repeat(server.NEXTRADE_INVOICE_LIMITS.csv_bytes + 1))), /do not split journal rows manually/);
      await post({ action: 'other' }, 400); await post({ action: 'list', company_id: 'KTC' }, 400);
    });
    await test('verified caller and view/manage gates fail closed before data operations', async () => {
      calls = []; caller = { error: 'Unauthorized', status: 401 }; await post({ action: 'list' }, 401);
      caller = { userId: actor }; access = { view: false, manage: true }; await post({ action: 'list' }, 403);
      access = { view: true, manage: false }; await post({ action: 'import', ...input() }, 403);
      await post({ action: 'selection', id: actor, revision: 1, included: true }, 403);
      access = { view: true, manage: true, readError: true }; await post({ action: 'detail', id: actor }, 503);
      assert.deepEqual(calls, []); access = { view: true, manage: true };
    });
    await test('real permission resolver denies revenue-off users and role-only admins', () => {
      const granted = { role: 'admin', mp: { 'company.nextrade.view': true, 'company.nextrade.manage': true }, deny: {} };
      for (const key of ['company.nextrade.view', 'company.nextrade.manage']) {
        assert.equal(permissions.userHasPermission(granted, key), true);
        assert.equal(permissions.userHasPermission({ ...granted, deny: { 'pnl.view_revenue': true } }, key), false);
        assert.equal(permissions.userHasPermission({ ...granted, mp: {} }, key), false);
      }
    });
    await test('preview is read-only; view-only can inspect but cannot import', async () => {
      calls = []; access.manage = false;
      const preview = await post({ action: 'preview', ...input(ledger) });
      assert.equal(preview.invoices[0].status, 'POSTED'); assert.equal(preview.can_import, false);
      assert(preview.warnings.length); assert.deepEqual(calls, []); access.manage = true;
      const bad = await post({ action: 'preview', ...input('Date,Amount\n2026-06-01,5') });
      assert.equal(bad.can_import, false); assert(bad.errors.length);
      await post({ action: 'import', ...input('Date,Amount\n2026-06-01,5') }, 422); assert.deepEqual(calls, []);
    });
    await test('import reparses CSV, sends uppercase whitelisted payload once with verified actor', async () => {
      calls = []; result = { data: { inserted: 1, updated: 0, unchanged: 0, rows: [] } };
      await post({ action: 'import', ...input(), user_id: 'spoof', invoices: [{ included: true }], included: true });
      assert.equal(calls.length, 1); assert.equal(calls[0][1], 'hub_import_nextrade_sales_invoices');
      const p = calls[0][2].p; assert.equal(p.actor, actor); assert.equal(p.invoices[0].status, 'SENT');
      assert.equal(p.invoices[0].included, undefined); assert.equal(p.invoices[0].company_id, undefined);
    });
    await test('list is scoped, ordered and paginated without loading all invoice lines', async () => {
      calls = []; result = { data: [invoice(), invoice()] };
      const out = await post({ action: 'list', from: '2026-06-01', to: '2026-12-01', limit: 1 });
      assert.equal(out.rows.length, 1); assert(out.has_more);
      assert(calls.some(c => c[0] === 'eq' && c[1] === 'company_id' && c[2] === 'NEXTRADE_BOOKS'));
      assert(calls.some(c => c[0] === 'eq' && c[1] === 'source_business_id' && c[2] === business));
      assert(!calls.find(c => c[0] === 'select')[1].includes('line_items'));
      assert.deepEqual(calls.at(-1), ['range', 0, 1]);
      calls = []; await post({ action: 'list', from: '2026-02-30', to: '2026-12-01' }, 400); assert.deepEqual(calls, []);
    });
    await test('detail returns line items, remains company scoped, handles missing rows', async () => {
      calls = []; result = { data: { ...invoice(), id: actor, revision: 0, included: false, company_id: 'NEXTRADE_BOOKS' } }; access.manage = false;
      const out = await post({ action: 'detail', id: actor }); assert.equal(out.row.line_items.length, 1);
      assert(calls.find(c => c[0] === 'select')[1].includes('line_items'));
      assert(calls.some(c => c[0] === 'eq' && c[1] === 'source_business_id' && c[2] === business));
      assert(calls.some(c => c[0] === 'eq' && c[1] === 'id' && c[2] === actor));
      result = { data: null }; await post({ action: 'detail', id: actor }, 404);
      await post({ action: 'detail', id: 'bad' }, 400); access.manage = true;
    });
    await test('selection validates CAS fields and returns the updated row', async () => {
      calls = []; await post({ action: 'selection', id: actor, included: 'true', revision: 1 }, 400);
      await post({ action: 'selection', id: actor, included: true, revision: 0 }, 400); assert.deepEqual(calls, []);
      result = { data: { row: { ...invoice(), id: actor, included: true, revision: 2 }, changed: true } };
      const out = await post({ action: 'selection', id: actor, included: true, revision: 1 });
      assert.equal(out.row.revision, 2); assert(out.row.selection_eligible);
      assert.equal(calls[0][1], 'hub_select_nextrade_sales_invoice'); assert.equal(calls[0][2].p.actor, actor);
    });
    await test('DB conflicts and missing schema are sanitized without success claims', async () => {
      for (const [token, status] of [['NT_INVOICE_SELECTION_CONFLICT', 409], ['NT_INVOICE_FORMAT_CONFLICT', 409], ['NT_INVOICE_REVISION_CONFLICT', 409], ['NT_INVOICE_NOT_ELIGIBLE', 422]]) {
        result = { error: { message: token + ' secret SQL detail' } };
        const out = await post({ action: 'import', ...input() }, status); assert(!JSON.stringify(out).includes('secret'));
      }
      result = { error: { code: 'PGRST205', message: 'internal secret' } };
      await post({ action: 'detail', id: actor }, 503);
    });
    await test('policy allows provisional DRAFT but blocks SAVED, cutoff and void', () => {
      for (const [date, status, reason] of [['2026-05-31', 'SENT', 'before_cutoff'], ['2026-06-01', 'SAVED', 'needs_review'], ['2026-06-01', 'VOID', 'void_or_cancelled']]) {
        const row = server.nextradeInvoicePolicy(invoice(csv('POLICY', status, date)));
        assert.equal(row.selection_eligible, false); assert.equal(row.selection_block_reason, reason);
      }
      assert.equal(server.nextradeInvoicePolicy(invoice(ledger)).status, 'POSTED');
      const draft = server.nextradeInvoicePolicy(invoice(csv('DRAFT', 'DRAFT')));
      assert(draft.provisional); assert(draft.selection_eligible); assert.equal(draft.needs_review, false);
      assert.equal(server.nextradeInvoicePolicyInfo().draft_selection, 'provisional');
    });
    await test('history setting errors fail closed for every action, super-admin bypasses setting', async () => {
      calls = []; windowResult = { error: { message: 'unreadable' } };
      for (const action of ['list', 'detail', 'preview', 'import', 'selection']) await post({ action, ...input(), id: actor }, 503);
      assert.deepEqual(calls, []);
      windowResult = { data: [{ value: { window: 'custom', customFrom: 'not-a-date' } }] };
      await post({ action: 'preview', ...input() }, 503);
      access.isSuperAdmin = true; const before = windowReads;
      const out = await post({ action: 'preview', ...input() }); assert.equal(out.policy.visibility_floor, null);
      assert.equal(windowReads, before); delete access.isSuperAdmin; windowResult = { data: [] };
    });
    await test('history clamps list, hides detail and forbids older preview/import without writes', async () => {
      windowResult = { data: [{ value: { window: 'custom', customFrom: '2026-07-01' } }] };
      calls = []; result = { data: [] };
      const out = await post({ action: 'list', from: '2026-06-01', to: '2026-08-01' });
      assert.equal(out.from, '2026-07-01'); assert.equal(out.policy.visibility_floor, '2026-07-01');
      assert(calls.some(c => c[0] === 'gte' && c[2] === '2026-07-01'));
      calls = []; assert.deepEqual((await post({ action: 'list', from: '2026-06-01', to: '2026-06-30' })).rows, []);
      assert.deepEqual(calls, []);
      result = { data: { ...invoice(), id: actor } };
      await post({ action: 'detail', id: actor }, 404);
      assert(calls.some(c => c[0] === 'gte' && c[2] === '2026-07-01'));
      calls = [];
      for (const action of ['preview', 'import']) await post({ action, ...input(), floor: null }, 403);
      assert.deepEqual(calls, []);
      result = { data: { inserted: 1, updated: 0, unchanged: 0, rows: [] } };
      await post({ action: 'import', ...input(csv('JULY', 'DRAFT', '2026-07-01')), floor: null });
      assert.equal(calls[0][2].p.floor, '2026-07-01'); assert.equal(calls[0][2].p.invoices[0].status, 'DRAFT');
      calls = []; result = { error: { message: 'NT_INVOICE_NOT_FOUND' } };
      await post({ action: 'selection', id: actor, included: false, revision: 1, floor: null }, 404);
      assert.equal(calls[0][2].p.floor, '2026-07-01'); windowResult = { data: [] };
    });
  } finally {
    for (const [key, value] of [['NEXT_PUBLIC_SUPABASE_URL', originalUrl], ['SUPABASE_SERVICE_ROLE_KEY', originalKey]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
}

async function sqlTests() {
  let PGlite;
  try { ({ PGlite } = require('@electric-sql/pglite')); }
  catch { ({ PGlite } = createRequire(path.resolve(process.env.PGLITE_DIR || 'D:/GITHUB/_test-tools/pglite', 'package.json'))('@electric-sql/pglite')); }
  const db = new PGlite();
  const run = async (sql, params = []) => (await db.query(sql, params)).rows;
  const importRows = async (invoices, floor = null) => (await run('select public.hub_import_nextrade_sales_invoices($1::jsonb) as result',
    [JSON.stringify({ actor, floor, source_business_id: business, confirmed_company_name: 'Nextrade LLC', invoices })]))[0].result;
  const select = async (row, included, revision = row.revision, floor = null) => (await run('select public.hub_select_nextrade_sales_invoice($1::jsonb) as result',
    [JSON.stringify({ actor, floor, id: row.id, included, revision })]))[0].result;
  const rows = () => run('select * from public.nextrade_sales_invoices order by source_key');
  const events = () => run('select * from public.nextrade_sales_invoice_events order by invoice_id, revision');
  try {
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls; grant usage on schema public to service_role; create table public.accounting_invoices(id int primary key, marker text); insert into public.accounting_invoices values(1,\'KTC untouched\');');
    const migration = fs.readFileSync(path.join(__dirname, '../sql/nextrade-sales-invoices.sql'), 'utf8');
    await test('actual SQL installs and replays in disposable PostgreSQL', async () => { await db.exec(migration); await db.exec(migration); });
    await db.exec('set role service_role');
    let saved;
    await test('SQL imports real parser uppercase payload unselected with revision and audit', async () => {
      const out = await importRows([{ ...invoice(), included: true, company_id: 'KTC', revision: 99 }]);
      saved = out.rows[0]; assert.equal(out.inserted, 1); assert.equal(saved.included, false); assert.equal(saved.revision, 1);
      assert.equal((await rows())[0].company_id, 'NEXTRADE_BOOKS'); assert.equal((await rows())[0].status, 'SENT');
      assert.equal((await events())[0].actor_id, actor);
    });
    await test('selection CAS, replay conflicts, and identical imports preserve selection', async () => {
      saved = (await select(saved, true)).row; assert.equal(saved.revision, 2);
      await assert.rejects(() => select(saved, false, 1), /NT_INVOICE_REVISION_CONFLICT/);
      const renamed = { ...invoice(), source_file: 'renamed.csv', line_items: invoice().line_items.map(l => ({ ...l, source_row: 900 })) };
      const out = await importRows([renamed]); assert.equal(out.unchanged, 1); assert(out.rows[0].included);
      assert.equal(out.rows[0].revision, 2); assert.equal((await events()).length, 2);
      assert.equal((await select(saved, true)).changed, false);
    });
    await test('selected changed invoice rolls back earlier batch inserts and audit atomically', async () => {
      const before = await rows(), audit = await events();
      await assert.rejects(() => importRows([invoice(csv('AA NEW')), invoice(csv('NT 1', 'SENT', '2026-06-01', 120))]), /NT_INVOICE_SELECTION_CONFLICT/);
      assert.deepEqual(await rows(), before); assert.deepEqual(await events(), audit);
    });
    await test('deselect then changed import advances revisions and keeps selection false', async () => {
      saved = (await select(saved, false)).row;
      const out = await importRows([invoice(csv('NT 1', 'PAID', '2026-06-01', 120))]);
      assert.equal(out.updated, 1); assert.equal(out.rows[0].revision, 4); assert.equal(out.rows[0].included, false);
      assert.equal((await events()).at(-1).action, 'reimport');
    });
    await test('ledger cannot downgrade richer invoice status/details, even when deselected', async () => {
      const before = await rows(), audit = await events();
      await assert.rejects(() => importRows([invoice(ledger)]), /NT_INVOICE_FORMAT_CONFLICT/);
      assert.deepEqual(await rows(), before); assert.deepEqual(await events(), audit);
    });
    await test('POSTED ledger imports remain POSTED; full invoice can enrich unselected ledger', async () => {
      const text = ledger.replaceAll('NT 1', 'LEDGER 2');
      const out = await importRows([invoice(text)]); const id = out.rows[0].id;
      assert.equal((await rows()).find(r => r.id === id).status, 'POSTED');
      const upgraded = await importRows([invoice(csv('LEDGER 2', 'PAID'))]); assert.equal(upgraded.updated, 1);
      assert.equal((await rows()).find(r => r.id === id).status, 'PAID');
      assert((await rows()).some(r => r.invoice_number === 'NT 1'));
    });
    await test('SQL rejects cutoff/SAVED/void, permits DRAFT; supports USD/CAD/EUR', async () => {
      for (const [number, status, date] of [['OLD', 'PAID', '2026-05-31'], ['SAVED', 'SAVED', '2026-06-01'], ['VOID', 'VOID', '2026-06-01'], ['CANCELLED', 'CANCELLED', '2026-06-01']]) {
        const row = (await importRows([invoice(csv(number, status, date))])).rows[0];
        await assert.rejects(() => select(row, true), /NT_INVOICE_NOT_ELIGIBLE/);
        assert.equal((await select(row, false)).changed, false);
      }
      for (const currency of ['USD', 'CAD', 'EUR']) {
        const row = (await importRows([invoice(csv(currency, 'SENT', '2026-06-01', 100, currency))])).rows[0];
        assert.equal((await select(row, true)).row.currency, currency);
      }
      const draft = (await importRows([invoice(csv('DRAFT', 'DRAFT'))])).rows[0];
      assert.equal((await select(draft, true)).row.status, 'DRAFT');
    });
    await test('SQL history floor hides old selections and blocks incoming/existing-date rewrites atomically', async () => {
      const before = await rows(), audit = await events();
      await assert.rejects(() => select(saved, false, saved.revision, '2026-07-01'), /NT_INVOICE_NOT_FOUND/);
      await assert.rejects(() => importRows([invoice(csv('AA JULY', 'SENT', '2026-07-01')), invoice(csv('ZZ OLD'))], '2026-07-01'), /NT_INVOICE_HISTORY_WINDOW/);
      await assert.rejects(() => importRows([invoice(csv('AA JULY', 'SENT', '2026-07-01')), invoice(csv('NT 1', 'PAID', '2026-07-01'))], '2026-07-01'), /NT_INVOICE_NOT_FOUND/);
      await assert.rejects(() => run('select public.hub_select_nextrade_sales_invoice($1::jsonb)', [JSON.stringify({ actor, id: saved.id, included: false, revision: 4 })]), /NT_INVOICE_INVALID_SELECTION/);
      assert.deepEqual(await rows(), before); assert.deepEqual(await events(), audit);
    });
    await test('SQL rejects malformed/duplicate batches and alternative-key duplicate identity', async () => {
      const before = await rows(), audit = await events();
      for (const bad of [{ status: 'sent' }, { subtotal: '100' }, { source_business_id: actor }, { source_hash: 'fake' }, { line_items: [null] }, { total: 106 }]) {
        await assert.rejects(() => importRows([invoice(csv('AA INSERT')), { ...invoice(csv('ZZ INVALID')), ...bad }]));
      }
      await assert.rejects(() => importRows([invoice(), invoice()]), /NT_INVOICE_INVALID_IMPORT/);
      await assert.rejects(() => importRows([{ ...invoice(), source_key: invoice().source_key + '-alias' }]), /duplicate key/);
      assert.deepEqual(await rows(), before); assert.deepEqual(await events(), audit);
    });
    await test('service role cannot delete invoices or modify audit history', async () => {
      await assert.rejects(() => run('delete from public.nextrade_sales_invoices'), /permission denied/);
      await assert.rejects(() => run("update public.nextrade_sales_invoice_events set action='selection'"), /permission denied/);
      await assert.rejects(() => run('delete from public.nextrade_sales_invoice_events'), /permission denied/);
    });
    await test('anon/authenticated cannot read tables or invoke privileged RPCs', async () => {
      for (const role of ['anon', 'authenticated']) {
        await db.exec('reset role; set role ' + role);
        await assert.rejects(rows, /permission denied/); await assert.rejects(events, /permission denied/);
        await assert.rejects(() => importRows([invoice()]), /permission denied/);
        await assert.rejects(() => select(saved, false), /permission denied/);
      }
      await db.exec('reset role');
      const rels = await run("select relrowsecurity from pg_class where relname in ('nextrade_sales_invoices','nextrade_sales_invoice_events')");
      assert.equal(rels.length, 2); assert(rels.every(r => r.relrowsecurity));
      assert.deepEqual(await run('select * from public.accounting_invoices'), [{ id: 1, marker: 'KTC untouched' }]);
    });
  } finally { await db.close(); }
}

(async () => {
  await apiTests();
  if (process.argv.includes('--api-only')) console.log(count + ' NextTrade API checks passed.');
  else { await sqlTests(); console.log(count + ' NextTrade backend/SQL checks passed (no live database).'); }
})()
  .catch(error => { console.error(error); process.exitCode = 1; });

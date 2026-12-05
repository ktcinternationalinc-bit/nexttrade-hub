// Execute the real route with Sucrase and isolated, read-only database stand-ins.
// No environment credentials, SDK clients, network calls or database writes are used.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { transform } = require(process.env.SUCRASE_PATH || 'sucrase');
const root = path.resolve(__dirname, '..');
const AUTH = '11111111-1111-4111-8111-111111111111';
const PROFILE = '22222222-2222-4222-8222-222222222222';
const ORIGIN = 'https://example.invalid';
const ROUTE = 'src/app/api/accounting/profitability-cash-flow/route.js';
const REQUEST = 'src/lib/profitability-cash-request.js';
const SOURCE = 'src/lib/profitability-cash-source.js';
const GRANTS = ['accounting.clickbooks.access', 'pnl.view', 'pnl.view_margin', 'pnl.view_revenue',
  'accounting.view_totals', 'accounting.view_invoicing', 'accounting.change_dates'];
const clone = value => structuredClone(value);

function split(expression) {
  const parts = []; let depth = 0, start = 0;
  for (let i = 0; i < expression.length; i++) {
    if (expression[i] === '(') depth++;
    if (expression[i] === ')') depth--;
    if (expression[i] === ',' && !depth) { parts.push(expression.slice(start, i)); start = i + 1; }
  }
  return parts.concat(expression.slice(start));
}
function matches(row, expression) {
  if (expression.startsWith('and(')) return split(expression.slice(4, -1)).every(part => matches(row, part));
  if (expression.startsWith('or(')) return split(expression.slice(3, -1)).some(part => matches(row, part));
  const match = /^([\w]+)\.(eq|neq|is|gte|lte|gt|lt)\.(.*)$/.exec(expression);
  assert(match, 'Unsupported query expression: ' + expression);
  const [, field, op, raw] = match;
  const expected = raw === 'null' ? null : raw === 'true' ? true : raw === 'false' ? false : raw;
  const actual = row[field];
  if (op === 'is') return expected === null ? actual == null : actual === expected;
  if (actual == null) return false;
  if (op === 'eq') return actual === expected;
  if (op === 'neq') return actual !== expected;
  if (op === 'gte') return actual >= expected;
  if (op === 'lte') return actual <= expected;
  if (op === 'gt') return actual > expected;
  return actual < expected;
}

function harness(options = {}) {
  const calls = [], writers = [], modules = new Map();
  const state = { signedIn: true, role: 'staff', grants: [...GRANTS], denies: [], floor: null, enforceChildOrigin: true,
    hiddenPayroll: ['payroll-bill'], periodOverrides: {}, ...options };
  const env = { NEXT_PUBLIC_SUPABASE_URL: ORIGIN, NEXT_PUBLIC_SUPABASE_ANON_KEY: 'synthetic-anon', SUPABASE_SERVICE_ROLE_KEY: 'synthetic-service' };
  let business;
  const fixtureBank = (id, account_id, extra = {}) => ({ id, account_id, wave_business_id: business,
    date: '2026-06-05', posted_date: '2026-06-06', direction: 'in', amount_abs: '10', iso_currency: 'USD',
    pending: false, review_status: 'reviewed', name: id, plaid_transaction_id: 'provider:' + id,
    bank_source: 'statement', wave_category_name: 'Sales', wave_account_id: 'wave-sales',
    classification: 'sales', category_verified: true, linked_id: 'invoice', linked_type: 'invoice', ...extra });
  function tableRows(table) {
    if (state.tables?.[table]) return state.tables[table];
    if (table === 'users') return [{ id: PROFILE, role: state.role }];
    if (table === 'module_permissions') return state.grants.map(module_name => ({ user_id: PROFILE, module_name, has_access: true }))
      .concat(state.denies.map(module_name => ({ user_id: PROFILE, module_name, has_access: false })));
    if (table === 'app_settings') return state.floor ? [{ key: 'accounting_visibility_window', value: { window: 'custom', customFrom: state.floor } }] : [];
    if (table === 'plaid_accounts') return [
      { plaid_account_id: 'public-bank', name: 'Public bank', type: 'depository', iso_currency: 'USD', wave_business_id: business, is_private: false },
      { plaid_account_id: 'private-bank', name: 'PRIVATE ACCOUNT', type: 'depository', iso_currency: 'USD', wave_business_id: business, is_private: true },
      { plaid_account_id: 'foreign-bank', name: 'OTHER COMPANY', type: 'depository', iso_currency: 'USD', wave_business_id: 'other-business', is_private: false },
    ];
    if (table === 'bank_transactions') return [fixtureBank('public-row', 'public-bank'), fixtureBank('private-row', 'private-bank'),
      fixtureBank('foreign-row', 'foreign-bank', { wave_business_id: 'other-business' })];
    if (table === 'vendor_bills') return [
      { id: 'rent', bill_number: 'R1', vendor_name: 'Landlord', bill_date: '2026-06-05', currency: 'USD', total_amount: 20,
        category: 'rent', record_status: 'active', validation_status: 'validated', disputed: false, wave_business_id: business },
      { id: 'payroll-bill', bill_date: '2026-06-05', currency: 'USD', total_amount: 9999, category: 'payroll',
        record_status: 'active', validation_status: 'validated', disputed: false, wave_business_id: business },
    ];
    if (table === 'accounting_invoices') return [];
    if (table === 'nextrade_sales_invoices') return [];
    if (table === 'nextrade_invoice_evidence' || table === 'nextrade_cost_mappings' || table === 'nextrade_cost_matches') return [];
    // NT typed line costs (Max 4 Dec): installed and empty by default; its absence / failures are tested below.
    if (table === 'nextrade_line_costs') return [];
    // NT own groups (GM 4 Dec, strict read): installed and empty by default; absence / failures tested below.
    if (['nextrade_product_groups', 'nextrade_product_group_bill_names', 'nextrade_product_group_estimates'].includes(table)) return [];
    if (table === 'product_costs') return [];
    if (table === 'profitability_report_selections') return [];
    if (table === 'company_bill_links') return [];
    if (table === 'bank_transaction_splits' || table === 'vendor_bill_payments') return [];
    if (table === 'expense_categories') return [{ key: 'rent', label: 'Rent', kind: 'expense' }];
    if (state.realProfitability && (table.startsWith('pl_') || ['accounting_invoice_items', 'accounting_customers', 'vendor_bill_lines'].includes(table))) return [];
    throw new Error('Unexpected database table: ' + table);
  }
  function writer(name) { writers.push(name); throw new Error('Forbidden database writer: ' + name); }
  function query(table) {
    const call = { kind: 'query', table, ops: [] }; calls.push(call);
    const q = {
      select(columns) { call.columns = columns; if (table === 'bank_transactions' && columns.split(',').includes('wave_transaction_id')) throw new Error('column wave_transaction_id does not exist'); return q; },
      eq(field, value) { call.ops.push(['eq', field, value]); return q; },
      in(field, values) { call.ops.push(['in', field, values]); return q; },
      not(field, op, value) { assert.equal(op, 'in'); call.ops.push(['notIn', field, value]); return q; },
      or(expression) { call.ops.push(['or', expression]); return q; },
      gte(field, value) { call.ops.push(['gte', field, value]); return q; },
      lte(field, value) { call.ops.push(['lte', field, value]); return q; },
      order(field, opts) { call.ops.push(['order', field, opts]); return q; },
      range(start, end) { call.range = [start, end]; return q; },
      limit(value) { call.limit = value; return q; },
      maybeSingle() { call.single = true; return q; },
      then(resolve, reject) {
        return Promise.resolve().then(() => {
          if (state.queryError?.table === table && (state.queryError.start === undefined || call.range?.[0] === state.queryError.start)) return { data: null, error: { message: state.queryError.message || 'synthetic query failure', code: state.queryError.code } };
          let rows = clone(tableRows(table));
          for (const [op, field, value] of call.ops) {
            if (op === 'eq') rows = rows.filter(r => r[field] === value);
            else if (op === 'in') rows = rows.filter(r => value.includes(r[field]));
            else if (op === 'notIn') rows = rows.filter(r => r[field] != null && !value.replace(/^\(|\)$/g, '').split(',').includes(String(r[field])));
            else if (op === 'gte') rows = rows.filter(r => r[field] != null && r[field] >= value);
            else if (op === 'lte') rows = rows.filter(r => r[field] != null && r[field] <= value);
            else if (op === 'or') rows = rows.filter(r => split(field).some(e => matches(r, e)));
          }
          const orders = call.ops.filter(op => op[0] === 'order');
          rows.sort((a, b) => { for (const [, field, opts] of orders) { const order = String(a[field]).localeCompare(String(b[field])); if (order) return opts?.ascending === false ? -order : order; } return 0; });
          if (call.range) rows = rows.slice(call.range[0], call.range[1] + 1);
          if (call.limit !== undefined) rows = rows.slice(0, call.limit);
          if (call.columns && !call.columns.split(',').includes('*')) rows = rows.map(r => Object.fromEntries(call.columns.split(',').map(c => [c.trim(), r[c.trim()]])));
          return { data: call.single ? rows[0] || null : rows, error: null };
        }).then(resolve, reject);
      },
    };
    for (const name of ['insert', 'update', 'upsert', 'delete']) q[name] = () => writer(table + '.' + name);
    return q;
  }
  const db = { from: query,
    auth: { getUser: async token => ({ data: { user: state.signedIn && token === 'test-token' ? { id: AUTH } : null }, error: null }) },
    rpc: async (name, args) => {
      calls.push({ kind: 'rpc', name, args });
      if (name !== 'bank_visibility_profile_for_identity') return writer('rpc:' + name);
      return { data: [{ profile_id: PROFILE }], error: null };
    },
  };
  function payrollFilteredDb(raw, payroll) {
    assert.equal(raw, db); assert(payroll);
    return { ...raw, from(table) { calls.push({ kind: 'payroll-wrapper', table });
      const source = raw.from(table);
      if (!['vendor_bills', 'vendor_bill_payments'].includes(table) || !state.hiddenPayroll.length) return source;
      const select = source.select;
      source.select = columns => select(columns).not(table === 'vendor_bills' ? 'id' : 'bill_id', 'in', '(' + state.hiddenPayroll.join(',') + ')');
      return source;
    } };
  }
  function load(relative) {
    const file = path.isAbsolute(relative) ? relative : path.join(root, relative);
    if (modules.has(file)) return modules.get(file).exports;
    const m = { exports: {} }; modules.set(file, m);
    const localRequire = name => {
      if (name === 'next/server') return { NextResponse: { json: (body, opts) => Response.json(body, opts) } };
      if (name === '@supabase/supabase-js') return { createClient: () => db };
      const resolved = name.startsWith('.') ? path.resolve(path.dirname(file), name.endsWith('.js') ? name : name + '.js') : null;
      const is = suffix => resolved === path.join(root, suffix);
      if (is('src/lib/payroll-bills.js')) return { payrollBillScope: async () => state.payrollError ? { error: 'Payroll scope failed', status: 503 } : { isSuper: state.role === 'super_admin', canSeeLines: true, pay: { splitSourceIds: new Set() } }, payrollFilteredDb };
      if (is('src/lib/nextrade-expenses-server.js') && !state.realNexttradeExpenses) return { loadNextradeExpenses: async (wrapped, fetchAll, scope) => {
        calls.push({ kind: 'nexttrade-loader', scope });
        assert.notEqual(wrapped, db); assert.equal(typeof fetchAll, 'function'); assert(scope);
        if (state.nexttradeError) throw new Error('Synthetic NextTrade source failure');
        return clone(state.nexttradeExpenses || []);
      } };
      if (is('src/lib/profitability-load-server.js') && !state.realProfitability) return { fetchAllRows: async build => {
        const result = await build().range(0, 999);
        if (result.error) throw new Error(result.error.message);
        return result.data;
      }, loadProfitabilityInput: async wrapped => {
        calls.push({ kind: 'profitability-loader' });
        if (state.onOrderRead) await state.onOrderRead();
        const bills = await wrapped.from('vendor_bills').select('id,currency,record_status,validation_status,disputed,total_amount');
        if (state.sourceError) throw new Error('Synthetic source failure');
        return state.loaded || { input: { bills: bills.data }, billsNote: bills.error?.message || null, whNote: null };
      } };
      if (is('src/lib/profitability-assemble.js') && !state.realProfitability) return { splitReleases: load(resolved).splitReleases, assembleProfitability: input => {
        calls.push({ kind: 'assemble', input });
        if (state.realNexttradeCosts && input.invoices?.some(invoice => invoice.id.startsWith('nexttrade-cost:'))) return load(resolved).assembleProfitability(input);
        return { cells: clone(state.assembledCells || []), period: { from: input.date_from, to: input.date_to } };
      } };
      if (is('src/lib/profitability-window.js')) {
        const actual = load(resolved);
        return { ...actual, projectForWindow: (report, floor) => {
          calls.push({ kind: 'project', floor }); return actual.projectForWindow(report, floor);
        } };
      }
      if (is('src/app/api/accounting/bills/route.js')) return { POST: async request => {
        const body = await request.json(); calls.push({ kind: 'period', body, origin: request.headers.get('origin') });
        if (state.onPeriodRead) await state.onPeriodRead();
        assert.equal(body.action, 'period_stats'); assert.equal(body.user_id, PROFILE);
        // Use the actual child identity guard as well as the parent route's guard.
        if (state.enforceChildOrigin) {
          const who = await load('src/lib/verified-caller.js').verifiedCaller(request, body, () => db);
          if (who.error) return Response.json({ error: who.error }, { status: who.status });
        }
        if (state.periodMalformed) return new Response('not json');
        if (state.periodError) return Response.json({ ok: false, error: 'Synthetic period failure' }, { status: state.periodError });
        return Response.json({ from: body.from, to: body.to, vis: { fin: true, inv: true }, rows_visible: true,
          paid_comparison: { rows_visible: true }, spending: { party_funds: [] }, ...state.periodOverrides });
      } };
      if (resolved) return load(resolved);
      if (name === 'node:crypto' || name === 'crypto') return require(name);
      throw new Error('Unexpected external dependency: ' + name);
    };
    const code = transform(fs.readFileSync(file, 'utf8'), { transforms: ['imports', 'jsx'], filePath: file }).code;
    new Function('require', 'module', 'exports', 'process', 'fetch', code)(localRequire, m, m.exports, { env }, () => { throw new Error('Network access forbidden in route tests'); });
    return m.exports;
  }
  business = load('src/lib/business-of.js').US_WAVE_BUSINESS_ID;
  function request(body = {}, headers = {}) {
    return new Request(ORIGIN + '/api/accounting/profitability-cash-flow', { method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Authorization: 'Bearer test-token', ...headers },
      body: JSON.stringify({ action: 'report', date_from: '2026-06-01', date_to: '2026-06-30', ...body }) });
  }
  async function run(body, headers) {
    const response = await load(ROUTE).POST(request(body, headers));
    assert.deepEqual(writers, [], 'The report attempted a write');
    return { response, status: response.status, body: await response.json() };
  }
  return { state, calls, writers, db, env, load, request, run, fixtureBank, business };
}

test('real route denies missing/invalid identity and mismatched body identity before report reads', async () => {
  for (const [options, body, headers, status] of [[{ signedIn: false }, {}, {}, 401], [{}, {}, { Authorization: '' }, 401],
    [{}, { user_id: 'someone-else' }, {}, 403], [{}, {}, { Origin: 'https://other.invalid' }, 403]]) {
    const h = harness(options), result = await h.run(body, headers);
    assert.equal(result.status, status); assert(!h.calls.some(c => ['period', 'profitability-loader'].includes(c.kind)));
  }
});

test('each required KTC, margin, revenue, financial and invoice grant is enforced using the real resolver', async () => {
  for (const grant of GRANTS.filter(key => key !== 'accounting.change_dates')) {
    const h = harness({ denies: [grant] });
    if (grant === 'accounting.clickbooks.access') h.state.grants = h.state.grants.filter(key => key !== grant);
    assert.equal((await h.run()).status, 403, grant);
    assert(!h.calls.some(c => c.kind === 'period' || c.kind === 'profitability-loader'));
  }
  assert.equal((await harness({ role: 'admin', grants: [] }).run()).status, 403);
});

test('NextTrade controls require a separate company grant and unauthorized comparison rows are not exposed', async () => {
  for (const body of [{ include_nexttrade: true }, { include_nexttrade_sales: true }]) {
    const h = harness(); assert.equal((await h.run(body)).status, 403);
    assert(!h.calls.some(c => c.kind === 'period'));
  }
  const h = harness({ periodOverrides: { paid_comparison: { rows_visible: true,
    nextrade_charges: { rows: [{ id: 'restricted-nexttrade', date: '2026-06-05', cents: 1200, category: 'rent' }] },
    managed_sales_receipts: { rows: [{ id: 'restricted-receipt', date: '2026-06-05', cents: 1200 }] } } } });
  const result = await h.run(); assert.equal(result.status, 200, result.body.error);
  assert(!JSON.stringify(result.body).includes('restricted-nexttrade'));
  assert(!JSON.stringify(result.body).includes('restricted-receipt'));
});

test('the reference total counts scoped bills by bill date independently of P&L costs and payments', async () => {
  const fixture = (id, bill_date, currency, total_amount, extra = {}) => ({ id, bill_date, currency, total_amount,
    category: 'supplier', bill_type: 'supplier', record_status: 'active', validation_status: 'unreviewed', ...extra });
  const h = harness({ tables: {
    vendor_bills: [fixture('stock', '2026-06-03', 'USD', 1000), fixture('credit', '2026-06-08', 'USD', 125, { bill_type: 'credit_note' }),
      fixture('cad', '2026-06-09', 'CAD', 60), fixture('void', '2026-06-10', 'USD', 90, { record_status: 'void' }),
      fixture('payroll-bill', '2026-06-11', 'USD', 8000), fixture('nt', '2026-06-12', 'USD', 9200),
      fixture('missing', '2026-06-13', null, 5), fixture('outside', '2026-05-25', 'USD', 200),
      fixture('outside-partial-month', '2026-06-01', 'USD', 456), fixture('july', '2026-07-01', 'USD', 320)],
    company_bill_links: [{ id: 'nt-link', bill_id: 'nt', company_id: 'NEXTRADE_BOOKS', status: 'active' }],
  } });
  const result = await h.run({ date_from: '2026-06-02', date_to: '2026-08-31' });
  assert.equal(result.status, 200, result.body.error);
  assert.deepEqual(result.body.report.vendorBills, [
    { month: '2026-06', count: 4, missing: 1, amounts: { CAD: 6000, USD: 87500 } },
    { month: '2026-07', count: 1, missing: 0, amounts: { USD: 32000 } },
    { month: '2026-08', count: 0, missing: 0, amounts: {} },
  ]);
  assert.equal(result.body.report.profitability.totals.operating_expenses_cents, 0);
});

test('canonical NextTrade sources load only for an authorized selected option and failures propagate', async () => {
  const grants = [...GRANTS, 'company.nextrade.view'];
  const off = harness({ grants }); assert.equal((await off.run()).status, 200);
  assert(!off.calls.some(c => c.kind === 'nexttrade-loader'));
  for (const body of [{ include_nexttrade: true }, { include_nexttrade_sales: true }]) {
    const h = harness({ grants }), result = await h.run(body); assert.equal(result.status, 200, result.body.error);
    assert.equal(h.calls.filter(c => c.kind === 'nexttrade-loader').length, 1);
  }
  const failure = await harness({ grants, nexttradeError: true }).run({ include_nexttrade: true });
  assert.equal(failure.status, 503); assert.equal(failure.body.report, undefined);
});

test('optional exact-cost schema absence differs from permission and connection failures', async () => {
  const grants = [...GRANTS, 'company.nextrade.view'];
  for (const code of ['PGRST205', '42P01']) {
    const h = harness({ grants, queryError: { table: 'nextrade_cost_matches', code, message: 'Missing nextrade_cost_matches' } });
    assert.equal((await h.run({ include_nexttrade_sales: true })).status, 200);
  }
  for (const code of ['42501', '57014', undefined]) {
    const h = harness({ grants, queryError: { table: 'nextrade_cost_matches', code, message: 'Cannot read nextrade_cost_matches' } });
    const result = await h.run({ include_nexttrade_sales: true });
    assert.equal(result.status, 503); assert.equal(result.body.report, undefined);
  }
});

test('NextTrade-only groups: a missing table reads as no groups; permission, timeout, column and connection failures fail closed', async () => {
  const grants = [...GRANTS, 'company.nextrade.view'];
  for (const code of ['PGRST205', '42P01']) {
    const h = harness({ grants, queryError: { table: 'nextrade_product_groups', code, message: 'Missing nextrade_product_groups' } });
    assert.equal((await h.run({ include_nexttrade_sales: true })).status, 200);
  }
  for (const table of ['nextrade_product_groups', 'nextrade_product_group_estimates']) {
    for (const code of ['42501', '57014', '42703', 'PGRST204', undefined]) {
      const h = harness({ grants, queryError: { table, code, message: 'Cannot read ' + table } });
      const result = await h.run({ include_nexttrade_sales: true });
      assert.equal(result.status, 503, table + ' ' + code); assert.equal(result.body.report, undefined);
    }
  }
});

test('typed NextTrade line costs: a missing table reads as nothing typed; permission, timeout and connection failures fail closed', async () => {
  const grants = [...GRANTS, 'company.nextrade.view'];
  for (const code of ['PGRST205', '42P01']) {
    const h = harness({ grants, queryError: { table: 'nextrade_line_costs', code, message: 'Missing nextrade_line_costs' } });
    assert.equal((await h.run({ include_nexttrade_sales: true })).status, 200);
  }
  for (const code of ['42501', '57014', '42703', 'PGRST204', undefined]) {
    const h = harness({ grants, queryError: { table: 'nextrade_line_costs', code, message: 'Cannot read nextrade_line_costs' } });
    const result = await h.run({ include_nexttrade_sales: true });
    assert.equal(result.status, 503); assert.equal(result.body.report, undefined);
  }
});

const fixtureUuid = value => {
  if (/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) return value;
  const hash = require('node:crypto').createHash('sha256').update(String(value)).digest('hex');
  return hash.slice(0, 8) + '-' + hash.slice(8, 12) + '-4' + hash.slice(13, 16) + '-8' + hash.slice(17, 20) + '-' + hash.slice(20, 32);
};
const importedInvoice = (extra = {}) => {
  const row = { id: 'imported-1', company_id: 'NEXTRADE_BOOKS',
  source_business_id: 'ab963999-2347-4d70-9c92-1795c39c6f21', invoice_number: 'NT-1',
  invoice_date: '2026-06-01', customer: 'Imported customer', currency: 'USD', status: 'SENT',
  subtotal: 100, tax: 8, total: 108, included: true, revision: 1,
  line_items: [{ id: 'one', description: 'First product', amount: 60, quantity: 2, unit_price: 30 },
    { id: 'two', description: 'Second product', amount: 40, quantity: 1, unit_price: 40 }], ...extra };
  row.source_hash = extra.source_hash || require('node:crypto').createHash('sha256').update(String(row.id)).digest('hex');
  row.source_key = 'wave:' + row.source_business_id + ':invoice:' + (extra.source_key || row.id);
  row.id = fixtureUuid(row.id);
  return row;
};

test('imported invoices require the sales option and company permission, never child-injected sources', async () => {
  const grants = [...GRANTS, 'company.nextrade.view'];
  for (const [allowed, body] of [[false, {}], [false, { include_nexttrade_sales: true }], [true, {}], [true, { include_nexttrade: true }]]) {
    const h = harness({ grants: allowed ? grants : GRANTS, periodOverrides: {
      nexttrade_invoice_sources: [importedInvoice()], nexttrade_invoices_available: true,
    } });
    const result = await h.run(body);
    assert.equal(result.status, !allowed && body.include_nexttrade_sales ? 403 : 200);
    assert(!h.calls.some(call => call.table === 'nextrade_sales_invoices'));
    assert(!JSON.stringify(result.body).includes('Imported customer'));
  }
});

test('invoice cost reads use authorized June-to-today scope while displayed sales retain report boundaries', async () => {
  const invoices = [importedInvoice(), importedInvoice({ id: 'may', invoice_date: '2026-05-31' }),
    importedInvoice({ id: 'late', invoice_date: '2026-07-01' }), importedInvoice({ id: 'foreign', company_id: 'OTHER' }),
    importedInvoice({ id: 'wrong-source', source_business_id: 'OTHER' }),
    importedInvoice({ id: 'unchecked', source_key: 'unchecked', included: false })];
  const h = harness({ grants: [...GRANTS, 'company.nextrade.view'], tables: { nextrade_sales_invoices: invoices } });
  const result = await h.run({ include_nexttrade_sales: true, date_from: '2026-05-01' });
  assert.equal(result.status, 200, result.body.error);
  const report = result.body.report;
  assert.equal(report.profitability.totals.nexttrade_sales_cents, 10000);
  const rows = report.profitability.rows.filter(row => row.sourceType === 'nexttrade_invoice_line');
  assert.equal(rows.length, 4); assert.equal(rows.filter(row => row.included).length, 2);
  assert(rows.every(row => !row.invoice_id && ['imported-1', 'unchecked'].map(fixtureUuid).includes(row.nextrade_invoice_id)));
  assert(!report.cash.rows.some(row => row.nextrade_invoice_id));
  const query = h.calls.find(call => call.table === 'nextrade_sales_invoices');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  for (const op of [['eq', 'company_id', 'NEXTRADE_BOOKS'], ['eq', 'source_business_id', importedInvoice().source_business_id],
    ['gte', 'invoice_date', '2026-06-01'], ['lte', 'invoice_date', today > '2026-06-30' ? today : '2026-06-30']]) assert(query.ops.some(item => JSON.stringify(item) === JSON.stringify(op)));
  assert.deepEqual(query.range, [0, 999]);
  const limited = harness({ grants: [...GRANTS, 'company.nextrade.view'], floor: '2026-06-15', tables: { nextrade_sales_invoices: invoices } });
  assert.equal((await limited.run({ include_nexttrade_sales: true })).body.report.profitability.totals.nexttrade_sales_cents, 0);
  assert(limited.calls.find(call => call.table === 'nextrade_sales_invoices').ops.some(op => op[0] === 'gte' && op[2] === '2026-06-15'));
  const futureDate = new Date(today + 'T12:00:00Z'); futureDate.setUTCDate(futureDate.getUTCDate() + 10);
  const futureTo = futureDate.toISOString().slice(0, 10), future = harness({ grants: [...GRANTS, 'company.nextrade.view'] });
  const futureResult = await future.run({ include_nexttrade_sales: true, date_to: futureTo });
  assert.equal(futureResult.status, 200, futureResult.body.error);
  assert(future.calls.find(call => call.table === 'nextrade_sales_invoices').ops.some(op => op[0] === 'lte' && op[2] === futureTo));
});

test('cross-month imported invoice reserves its supplier portion without appearing in June sales or creating writes', async () => {
  const supplier = { id: 'nt-supplier', bill_number: 'B-NT', vendor_name: 'Paper supplier', bill_date: '2026-06-01',
    total_amount: 100, currency: 'USD', record_status: 'active', validation_status: 'validated', release_number: '1002-test', bill_type: 'supplier' };
  const groupId = fixtureUuid('paper-group');
  const imported = importedInvoice({ id: 'july-cost-invoice', source_key: 'wave:july-cost', invoice_number: 'NT-JULY', invoice_date: '2026-07-10',
    subtotal: 100, tax: 0, total: 100, line_items: [{ id: 'july-product', description: 'Paper product', product_code: 'PAPER', line_kind: 'product', quantity: 40, unit_price: 2.5, amount: 100, unit: 'lb', release_number: '1002-test' }] });
  const input = { groups: [{ id: groupId, display_name: 'Paper', active: true }],
    groupNames: [{ group_id: groupId, source: 'invoice', name_key: 'paper product', raw_name: 'Paper product' },
      { group_id: groupId, source: 'bill', name_key: 'texas paper', raw_name: 'Texas paper' }],
    nameUnits: [{ name_key: 'paper product', unit: 'lb' }], bills: [supplier],
    billLines: [{ id: 'supplier-product', bill_id: supplier.id, line_kind: 'item', description: 'Texas paper', qty: 100,
      unit: 'lb', amount: 100, cost_amount: 100, commission_amount: 0 }] };
  const h = harness({ grants: [...GRANTS, 'company.nextrade.view'], realNexttradeCosts: true, loaded: { input },
    tables: { vendor_bills: [supplier], nextrade_sales_invoices: [imported], nextrade_cost_mappings: [
      { company_id: 'NEXTRADE_BOOKS', product_code: 'PAPER', unit: 'lb', group_id: groupId, revision: 1 }] },
    nexttradeExpenses: [{ id: 'nt-expense', bill_id: supplier.id, source_transaction_id: 'nt-bank', date: '2026-06-01',
      posted_date: '2026-06-01', cents: 10000, included_cents: 10000, category: 'professional_fees', kind: 'expense', currency: 'USD', direction: 'out' }] });
  const opts = { include_nexttrade: true, include_nexttrade_sales: true };
  const june = await h.run(opts);
  assert.equal(june.status, 200, june.body.error);
  assert.equal(june.body.report.profitability.totals.nexttrade_sales_cents, 0);
  assert.equal(june.body.report.profitability.totals.nexttrade_product_cost_cents, 0);
  assert.equal(june.body.report.profitability.totals.nexttrade_expenses_cents, 6000);
  assert(!june.body.report.profitability.rows.some(row => ['nexttrade_invoice_line', 'nexttrade_product_cost'].includes(row.sourceType)));
  const remaining = june.body.report.profitability.expenseSelectionRows.find(row => row.sourceType === 'nexttrade_expense');
  assert.equal(remaining.nexttrade_product_cost_consumed_cents, 4000);
  const full = await h.run({ ...opts, date_to: '2026-07-31' });
  assert.equal(full.status, 200, full.body.error);
  assert.equal(full.body.report.profitability.totals.nexttrade_sales_cents, 10000);
  assert.equal(full.body.report.profitability.totals.nexttrade_product_cost_cents, 4000);
  assert.equal(full.body.report.monthly.find(row => row.month === '2026-06').profitability.nexttrade_expenses_cents, 6000);
  h.state.tables.nextrade_sales_invoices[0].included = false;
  const excluded = await h.run(opts);
  assert.equal(excluded.status, 200, excluded.body.error);
  assert.equal(excluded.body.report.profitability.totals.nexttrade_expenses_cents, 10000);
  assert.deepEqual(h.writers, []);
});

test('invoice pagination reads all rows; first/later-page errors fail closed without a partial report', async () => {
  const tables = { nextrade_sales_invoices: Array.from({ length: 1001 }, (_, index) => importedInvoice({
    id: 'invoice-' + String(index).padStart(4, '0'), source_key: 'source-' + index,
  })) };
  const grants = [...GRANTS, 'company.nextrade.view'];
  const h = harness({ grants, tables });
  const result = await h.run({ include_nexttrade_sales: true });
  assert.equal(result.status, 200, result.body.error);
  assert.equal(result.body.report.profitability.totals.nexttrade_sales_cents, 10010000);
  assert.deepEqual(h.calls.filter(call => call.table === 'nextrade_sales_invoices' && call.range?.[1] - call.range?.[0] === 999)
    .map(call => call.range), [[0, 999], [1000, 1999]]);
  for (const start of [0, 1000]) {
    const failed = await harness({ grants, tables, queryError: { table: 'nextrade_sales_invoices', start } }).run({ include_nexttrade_sales: true });
    assert.equal(failed.status, 503); assert.equal(failed.body.report, undefined);
  }
  const empty = await harness({ grants }).run({ include_nexttrade_sales: true });
  assert.equal(empty.status, 200);
  assert.equal(empty.body.report.profitability.totals.nexttrade_sales_cents, 0);
  assert(empty.body.report.warnings.some(w => w.code === 'nexttrade_invoices_empty'));
  assert(empty.body.report.warnings.some(w => w.code === 'nexttrade_invoice_coverage_unverified'));
  assert.deepEqual(h.writers, []);
});

test('route enriches journal-only imports from original evidence with mapped product cost and no service weight', async () => {
  const groupId = fixtureUuid('evidence-paper-group');
  const supplier = { id: 'evidence-supplier', bill_number: 'B-EVIDENCE', vendor_name: 'Synthetic supplier', bill_date: '2026-06-01',
    total_amount: 100, currency: 'USD', record_status: 'active', validation_status: 'validated', release_number: '1002-evidence', bill_type: 'supplier' };
  const invoice = importedInvoice({ id: 'evidence-invoice', invoice_number: '1002-evidence',
    line_items: [{ id: 'journal-only', description: 'Original journal summary', amount: 100, quantity: null, unit_price: null }] });
  const original = clone(invoice);
  const h = harness({ grants: [...GRANTS, 'company.nextrade.view'], realNexttradeCosts: true,
    loaded: { input: { groups: [{ id: groupId, display_name: 'Paper', active: true }],
      groupNames: [{ group_id: groupId, source: 'bill', name_key: 'texas paper', raw_name: 'Texas paper' }],
      bills: [supplier], billLines: [{ id: 'evidence-supplier-line', bill_id: supplier.id, line_kind: 'item', description: 'Texas paper',
        qty: 100, unit: 'lb', amount: 100, cost_amount: 100, commission_amount: 0 }] } },
    tables: { vendor_bills: [supplier], nextrade_sales_invoices: [invoice], nextrade_cost_mappings: [
      { company_id: 'NEXTRADE_BOOKS', product_code: 'PAPER', unit: 'lb', group_id: groupId, revision: 1 }] } });
  const capture = [['PAPER\nOriginal product description', 2, 35, 70], ['Freight service', 1, 30, 30]];
  const p = h.load('src/lib/nextrade-invoice-evidence.js').prepareNextradeInvoiceEvidence(invoice, {
    source_key: invoice.source_key, invoice_number: invoice.invoice_number, invoice_date: invoice.invoice_date, customer: invoice.customer,
    currency: invoice.currency, subtotal: 100, tax: 8, total: 108, source_kind: 'wave_rendered_table', observed_date: '2026-06-02',
    observed_url: 'https://next.waveapps.com/' + invoice.source_business_id + '/invoices/synthetic-evidence/view',
    original_table: { invoice_number: invoice.invoice_number, wave_invoice_id: 'synthetic-evidence',
      columns: ['description', 'quantity', 'unit_price', 'amount'], rows: capture },
    lines: capture.map(([description, quantity, unit_price, amount], index) => ({ description, quantity, unit_price, amount,
      line_kind: index ? 'service' : 'product', unit: index ? null : 'lb',
      ...(index ? {} : { unit_provenance: { kind: 'user_confirmation', actor_id: PROFILE, confirmed_date: '2026-06-02',
        statement: 'Synthetic owner confirms product quantity in pounds.', reference: 'Synthetic chat fixture' } }) })) }, { actor: PROFILE });
  h.state.tables.nextrade_invoice_evidence = [{ ...p, id: fixtureUuid('original-evidence'), evidence_hash: 'b'.repeat(64) }];
  const withoutSales = await h.run();
  const result = await h.run({ include_nexttrade_sales: true });
  assert.equal(result.status, 200, result.body.error);
  const rows = result.body.report.profitability.rows;
  const sales = rows.filter(row => row.sourceType === 'nexttrade_invoice_line');
  assert.equal(sales.length, 2); assert.equal(sales.reduce((n, row) => n + row.cents, 0), 10000);
  assert(sales.some(row => row.description === capture[0][0] && row.quantity === 2));
  assert(sales.some(row => row.description === 'Freight service' && row.quantity === null));
  const costs = rows.filter(row => row.sourceType === 'nexttrade_product_cost');
  const product = costs.find(row => row.product_code === 'PAPER');
  assert(product); assert.equal(product.quantity, 2); assert.equal(product.unit, 'lb'); assert.equal(product.cents, 200);
  assert.equal(product.original_invoice_evidence.id, fixtureUuid('original-evidence'));
  const amendments = [fixtureUuid('first-unit-confirmation')];
  const captureRow = h.state.tables.nextrade_invoice_evidence[0];
  const projected = structuredClone(captureRow.lines);
  projected[0].unit = 'yd';
  captureRow.nextrade_cost_unit_projection = { ids: amendments, lines: projected };
  h.state.tables.nextrade_sales_invoices[0].nextrade_invoice_cost_unit_ids = amendments;
  const corrected = await h.run({ include_nexttrade_sales: true });
  assert.equal(corrected.status, 200, corrected.body.error);
  const amended = corrected.body.report.profitability.rows.find(row => row.sourceType === 'nexttrade_product_cost' && row.product_code === 'PAPER');
  assert.equal(amended.unit, 'yd');
  assert.deepEqual(amended.original_invoice_evidence.cost_unit_amendment_ids, amendments);
  assert.notEqual(corrected.body.report.revision, result.body.report.revision);
  // Even identical effective amounts and units carry their specific confirmation identity.
  const secondIds = [fixtureUuid('second-unit-confirmation')];
  captureRow.nextrade_cost_unit_projection.ids = secondIds;
  h.state.tables.nextrade_sales_invoices[0].nextrade_invoice_cost_unit_ids = secondIds;
  const other = await h.run({ include_nexttrade_sales: true });
  assert.equal(other.status, 200, other.body.error);
  assert.notEqual(other.body.report.revision, corrected.body.report.revision);
  delete captureRow.nextrade_cost_unit_projection;
  delete h.state.tables.nextrade_sales_invoices[0].nextrade_invoice_cost_unit_ids;
  const service = costs.find(row => row.description === 'Freight service');
  assert(service); assert.equal(service.cents, 0); assert.equal(service.quantity, null); assert.equal(service.product_code, null);
  assert.equal(result.body.report.cash.totals.bank_net_cents, withoutSales.body.report.cash.totals.bank_net_cents);
  assert.deepEqual(h.state.tables.nextrade_sales_invoices[0], original);
  assert(h.calls.some(call => call.table === 'nextrade_invoice_evidence'));
  assert(h.calls.some(call => call.table === 'nextrade_cost_mappings'));
  assert.deepEqual(h.writers, []);
  h.state.queryError = { table: 'nextrade_invoice_evidence' };
  const failed = await h.run({ include_nexttrade_sales: true });
  assert.equal(failed.status, 503); assert.equal(failed.body.report, undefined);
});

test('canonical NextTrade cost and its linked KTC reimbursement bill are not deducted twice', async () => {
  const h = harness({ grants: [...GRANTS, 'company.nextrade.view'], nexttradeExpenses: [{ id: 'nt-cost', source_transaction_id: 'nt-bank',
    bill_id: 'rent', date: '2026-06-05', category: 'rent', currency: 'USD', cents: 2000, kind: 'expense' }] });
  h.state.tables = { company_bill_links: [{ id: 'link', bill_id: 'rent', company_id: 'NEXTRADE_BOOKS', status: 'active' }],
    bank_transactions: [h.fixtureBank('nt-bank', 'nexttrade-account', { wave_business_id: 'NEXTRADE_BOOKS', amount_abs: 20, direction: 'out' })] };
  const result = await h.run({ include_nexttrade: true }); assert.equal(result.status, 200, result.body.error);
  const totals = result.body.report.profitability.totals;
  assert.equal(totals.operating_expenses_cents, 2000); assert.equal(totals.nexttrade_expenses_cents, 0);
  const mirror = result.body.report.profitability.expenseSelectionRows.find(row => row.sourceType === 'nexttrade_expense');
  assert.equal(mirror.source_treatment, 'already_ktc');
  assert.equal(mirror.ktc_covered_cents, 2000);
  assert.equal(mirror.report_contribution_cents, 0);
  const ktcOnly = await h.run({ include_nexttrade: false });
  assert.equal(ktcOnly.status, 200, ktcOnly.body.error);
  assert.equal(ktcOnly.body.report.profitability.totals.operating_expenses_cents, 2000);
  assert.equal(ktcOnly.body.report.profitability.totals.nexttrade_expenses_cents, 0);
  h.state.tables.profitability_report_selections = [{ company_id: 'KTC', basis: 'profitability', month: '2026-06', currency: 'USD', revision: 1,
    decisions: { categories: {}, items: { 'bill:rent': { included: false, revision: 1 } } } }];
  const excluded = await h.run({ include_nexttrade: true });
  assert.equal(excluded.status, 200, excluded.body.error);
  assert.equal(excluded.body.report.profitability.totals.operating_expenses_cents, 0);
  assert.equal(excluded.body.report.profitability.totals.nexttrade_expenses_cents, 0);
  assert.deepEqual(excluded.body.report.cash, result.body.report.cash);
  assert.deepEqual(h.writers, []);
  const evidenceQuery = h.calls.find(c => c.table === 'bank_transactions' && c.ops.some(op => op[0] === 'in'));
  assert(evidenceQuery); assert(evidenceQuery.ops.some(op => op[0] === 'eq' && op[1] === 'wave_business_id' && op[2] === 'NEXTRADE_BOOKS'));
});

test('June NextTrade split flows through the linked KTC bill and an exactly matched cash payment', async () => {
  const h = harness({ grants: [...GRANTS, 'company.nextrade.view'], realNexttradeExpenses: true });
  const categories = [
    ['rent', 'Rent', 1827290, true],
    ['other_expense', 'Other expense', 2233000, false],
    ['bank_fees', 'Bank Fees', 89392, false],
    ['accounting_software', 'Accounting Software', 62900, true],
  ];
  h.state.tables = {
    bank_transactions: [
      h.fixtureBank('nt-bank', 'nexttrade-account', { date: '2026-06-08', wave_business_id: 'NEXTRADE_BOOKS',
        amount_abs: 42125.82, direction: 'out', company_category: 'rent' }),
      h.fixtureBank('ktc-payment', 'public-bank', { amount_abs: 42125.82, direction: 'out', classification: 'rent',
        wave_category_name: 'Rent', linked_type: null, linked_id: null }),
    ],
    vendor_bills: [{ id: 'rent', bill_date: '2026-06-08', currency: 'USD', total_amount: 42125.82,
      category: 'rent', record_status: 'active', validation_status: 'validated', wave_business_id: h.business }],
    company_bill_links: [{ id: 'link', bill_id: 'rent', source_bank_transaction_id: 'nt-bank', status: 'active', company_id: 'NEXTRADE_BOOKS' }],
    company_categories: categories.map(([key, label]) => ({ key, label, kind: 'expense', company_id: 'NEXTRADE_BOOKS' })),
    company_category_map: [],
    nextrade_ktc_pnl_exclusions: [],
    nextrade_bill_category_splits: [{ transaction_id: 'nt-bank', bill_id: 'rent',
      allocations: categories.map(([category, , cents, include_ktc]) => ({ category, cents, include_ktc })) }],
    expense_categories: categories.map(([key, label]) => ({ key, label, kind: 'expense' })),
    vendor_bill_payments: [{ id: 'payment', bill_id: 'rent', bank_transaction_id: 'ktc-payment', amount: 42125.82, voided: false }],
  };
  for (const include_nexttrade of [false, true]) {
    const result = await h.run({ include_nexttrade });
    assert.equal(result.status, 200, result.body.error);
    const { profitability, cash } = result.body.report;
    assert.equal(profitability.totals.operating_expenses_cents, 1890190);
    assert.equal(profitability.totals.nexttrade_expenses_cents, 0);
    assert.equal(cash.totals.bank_payments_cents, 4212582);
    assert.equal(cash.totals.ktc_management_expenses_cents, 1890190);
    assert.equal(cash.totals.ktc_expense_excluded_cents, 2322392);
    assert.equal(cash.totals.nexttrade_payments_cents, include_nexttrade ? 1890190 : 0);
    for (const rows of [profitability.expenseSelectionRows, cash.expenseSelectionRows]) {
      const ktc = rows.filter(row => row.company === 'KTC' && row.bill_id === 'rent');
      assert.equal(ktc.length, categories.length);
      for (const [category, , cents, included] of categories) {
        const part = ktc.find(row => row.category === category);
        assert.equal(part?.cents, cents);
        assert.equal(part?.included, included);
      }
    }
  }

  h.state.tables.profitability_report_selections = [{ company_id: 'KTC', basis: 'profitability', month: '2026-06',
    currency: 'USD', revision: 1, decisions: { categories: {}, items: { 'bill:rent': { included: false, revision: 1 } } } }];
  const excluded = await h.run({ include_nexttrade: true });
  assert.equal(excluded.body.report.profitability.totals.operating_expenses_cents, 0);
  assert.equal(excluded.body.report.profitability.totals.nexttrade_expenses_cents, 0);

  Object.assign(h.state.tables.bank_transactions[1], { date: '2026-07-02', posted_date: '2026-07-02' });
  const paidInJuly = await h.run({ date_from: '2026-07-01', date_to: '2026-07-31' });
  assert.equal(paidInJuly.status, 200, paidInJuly.body.error);
  assert.equal(paidInJuly.body.report.profitability.totals.operating_expenses_cents, 0);
  assert.equal(paidInJuly.body.report.cash.totals.bank_payments_cents, 4212582);
  assert.equal(paidInJuly.body.report.cash.totals.ktc_management_expenses_cents, 1890190);

  // A subsequent Run reads the current transaction split and category mappings.
  h.state.tables.profitability_report_selections = [];
  h.state.tables.company_categories[0].makes_ktc_bill = false;
  h.state.tables.company_categories.push({ key: 'software_subscription', label: 'Software subscription',
    kind: 'expense', company_id: 'NEXTRADE_BOOKS' });
  h.state.tables.company_category_map.push({ company_id: 'NEXTRADE_BOOKS', category_key: 'software_subscription', ktc_category: 'utilities' });
  h.state.tables.expense_categories.push({ key: 'utilities', label: 'Utilities', kind: 'expense' });
  const split = h.state.tables.nextrade_bill_category_splits[0];
  split.allocations = [
    { category: 'rent', cents: 1777290, include_ktc: true },
    { category: 'other_expense', cents: 2233000, include_ktc: false },
    { category: 'bank_fees', cents: 89392, include_ktc: true },
    { category: 'software_subscription', cents: 112900, include_ktc: true },
  ];
  const recategorized = await h.run({ include_nexttrade: true });
  assert.equal(recategorized.status, 200, recategorized.body.error);
  const june = recategorized.body.report.profitability;
  const ktc = june.expenseSelectionRows.filter(row => row.company === 'KTC' && row.included);
  assert.deepEqual(Object.fromEntries(ktc.map(row => [row.category, row.cents])), {
    rent: 1777290, bank_fees: 89392, utilities: 112900,
  });
  assert.equal(june.totals.operating_expenses_cents, 1979582);
  assert.equal(june.totals.nexttrade_expenses_cents, 0);

  const updatedCash = await h.run({ date_from: '2026-07-01', date_to: '2026-07-31' });
  assert.equal(updatedCash.status, 200, updatedCash.body.error);
  const july = updatedCash.body.report.cash;
  assert.equal(july.totals.bank_payments_cents, 4212582);
  assert.equal(july.totals.ktc_management_expenses_cents, 1979582);
  assert(july.expenseSelectionRows.some(row => row.category === 'utilities' && row.included && row.cents === 112900));
  assert(!july.expenseSelectionRows.some(row => row.category === 'accounting_software'));

  h.state.tables.nextrade_bill_category_splits[0].allocations = [];
  h.state.tables.company_categories[0].makes_ktc_bill = true;
  const cleared = await h.run();
  assert.equal(cleared.status, 200, cleared.body.error);
  assert.equal(cleared.body.report.profitability.totals.operating_expenses_cents, 4212582);
  assert.equal(cleared.body.report.profitability.expenseSelectionRows.filter(row => row.bill_id === 'rent').length, 1);
});

test('non-super payroll amounts cannot return through anonymous legacy comparison rows alongside masked canonical sources', async () => {
  const salary = 987654;
  for (const include_nexttrade of [true, false]) {
    const h = harness({ grants: [...GRANTS, 'company.nextrade.view'],
      nexttradeExpenses: [{ id: 'payroll-source', source_transaction_id: 'payroll-bank', date: '2026-06-05',
        cents: salary, who: 'Restricted Employee Name', category: 'payroll', kind: 'expense', payroll: true, bill_id: 'payroll-bill' }],
      periodOverrides: { paid_comparison: { rows_visible: true,
        // Exact non-super projection shape from buildPaidComparison: identifiers and payroll flag are removed, cents remain.
        nextrade_charges: { rows: [{ date: '2026-06-05', cents: salary, category: 'payroll', label: 'Payroll', kind: 'expense',
          source: 'NextTrade expense - transaction date', source_company: 'NextTrade' }] },
      } },
    });
    h.state.tables = { bank_transactions: [h.fixtureBank('payroll-bank', 'nexttrade-account',
      { wave_business_id: 'NEXTRADE_BOOKS', direction: 'out', amount_abs: '9876.54' })] };
    const result = await h.run({ include_nexttrade }); assert.equal(result.status, 200, result.body.error);
    assert(!JSON.stringify(result.body).includes('Restricted Employee Name'));
    const leaked = [];
    const inspect = (value, at = 'response') => {
      if (typeof value === 'number' && Math.abs(value) === salary) leaked.push(at);
      if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) inspect(child, at + '.' + key);
    };
    inspect(result.body);
    assert.deepEqual(leaked, [], 'Payroll reconstructed with include_nexttrade=' + include_nexttrade);
  }
});

test('permission, private-account, history-window and payroll lookup errors fail closed', async () => {
  for (const options of [{ queryError: { table: 'module_permissions' } }, { queryError: { table: 'plaid_accounts' } },
    { queryError: { table: 'app_settings' } }, { payrollError: true }]) {
    const h = harness(options), result = await h.run();
    assert.equal(result.status, 503); assert.equal(result.body.report, undefined);
  }
});

test('withheld spending for hidden starting balances cannot be reconstructed through direct bank coverage', async () => {
  const h = harness({ periodOverrides: { spending: null,
    spending_restricted: { reason: 'hidden starting balances', hidden_starting_balances: true } } });
  const result = await h.run();
  assert.equal(result.status, 403, 'A restricted period must not expose raw-bank coverage credits/debits');
  assert.equal(result.body.report, undefined);
  assert(!h.calls.some(call => call.table === 'bank_transactions'));
});

test('success uses only fixed period_stats action and verified identity, with no mutable APIs', async () => {
  const h = harness(), result = await h.run({ user_id: PROFILE, period_action: 'delete', arbitrary_write: true });
  assert.equal(result.status, 200, result.body.error);
  assert.equal(result.response.headers.get('Cache-Control'), 'private, no-store');
  const periods = h.calls.filter(c => c.kind === 'period'); assert.equal(periods.length, 1);
  assert.deepEqual(periods[0].body, { action: 'period_stats', user_id: PROFILE, from: '2026-06-01', to: '2026-06-30', paid_comparison: true });
  assert(h.calls.filter(c => c.kind === 'rpc').every(c => c.name === 'bank_visibility_profile_for_identity'));
  assert.equal((await harness().run({ action: 'save' })).status, 400);
});

test('delegated report request passes the actual same-origin identity guard', async () => {
  const result = await harness({ enforceChildOrigin: true }).run();
  assert.equal(result.status, 200, result.body.error);
});

test('company/private accounts and payroll bills are removed before cash and coverage output', async () => {
  const h = harness(), result = await h.run();
  assert.equal(result.status, 200, result.body.error);
  const output = JSON.stringify(result.body);
  for (const secret of ['private-row', 'private-bank', 'PRIVATE ACCOUNT', 'foreign-row', 'OTHER COMPANY', 'payroll-bill']) assert(!output.includes(secret), secret);
  assert.equal(result.body.report.coverage.byAccount.length, 1);
  assert.equal(result.body.report.coverage.byAccount[0].count, 1);
  assert(h.calls.filter(c => c.kind === 'payroll-wrapper' && c.table === 'vendor_bills').length >= 2);
  const bills = h.calls.filter(c => c.table === 'vendor_bills' && c.kind === 'query');
  assert(bills.every(c => c.ops.some(op => op[0] === 'notIn' && op[1] === 'id')));
});

test('cash cannot expose an account absent from the authorized company inventory', async () => {
  const h = harness();
  h.state.tables = { bank_transactions: [h.fixtureBank('orphan-sensitive-row', 'unmapped-account')] };
  const result = await h.run(); assert.equal(result.status, 200);
  assert(!JSON.stringify(result.body).includes('orphan-sensitive-row'));
  assert.equal(result.body.report.coverage.byAccount[0].count, 0);
  assert.equal(result.body.report.coverage.unmappedAccountRows, 1);
});

test('coverage query supplies real original-category/match fields and never nonexistent Wave transaction column', async () => {
  const h = harness(), result = await h.run(); assert.equal(result.status, 200, result.body.error);
  const bank = h.calls.find(c => c.table === 'bank_transactions');
  const fields = bank.columns.split(',');
  for (const field of ['wave_category_name', 'wave_account_id', 'hub_category', 'category_verified', 'linked_type', 'linked_id', 'plaid_transaction_id', 'bank_source']) assert(fields.includes(field), field);
  assert(!fields.includes('wave_transaction_id'));
  const coverage = result.body.report.coverage.byAccount[0];
  assert.equal(coverage.originalCategory.known, 1); assert.equal(coverage.matches.other, 1);
  assert.equal(coverage.hubCategory.verified, 1); assert.equal(coverage.provenance.plaidId, 1);
  assert.equal(coverage.status, 'NOT_VERIFIED');
});

test('raw bills retain review state and pending overhead is included provisionally', async () => {
  const h = harness();
  h.state.tables = { vendor_bills: [{ id: 'unreviewed-rent', bill_date: '2026-06-05', currency: 'USD', total_amount: 500,
    category: 'rent', record_status: 'active', validation_status: 'pending', disputed: false, wave_business_id: h.business }] };
  const result = await h.run(); assert.equal(result.status, 200, result.body.error);
  const row = result.body.report.profitability.rows.find(r => r.sourceId === 'unreviewed-rent');
  assert(row); assert.equal(row.included, true); assert.equal(row.reason, null);
  assert.equal(row.bill_review_status, 'pending'); assert.equal(row.status, 'unvalidated_bill');
  assert.match(row.review_note, /unvalidated/i);
  assert.equal(result.body.report.profitability.totals.known_operating_expenses_cents, 50000);
  assert.equal(result.body.report.profitability.totals.unvalidated_expense_cents, 50000);
  assert.equal(result.body.report.profitability.totals.unvalidated_expense_count, 1);
  const queries = h.calls.filter(c => c.table === 'vendor_bills' && c.range);
  assert(queries.some(c => c.columns.includes('validation_status') && c.columns.includes('disputed')));
});

test('RTM returned money reduces unexplained funding without creating a second bank movement', async () => {
  const h = harness({ periodOverrides: { spending: { party_funds: [{ party: 'RTM', transfers: [{ id: 'wire',
    lifetime_rows: [{ id: 'allocation', bill_id: 'supplier-bill', portion: 40, bill_total: 40 }],
    lifetime_refund_rows: [{ id: 'entry:refund-evidence', transfer_id: 'wire', incoming_line: 'refund', amount: 20,
      date: '2026-06-07', entered: '2026-06-07', date_basis: 'bank' }],
    lifetime_fee_rows: [],
  }] }] } } });
  h.state.tables = { bank_transactions: [h.fixtureBank('wire', 'public-bank', { direction: 'out', amount_abs: '100' }),
    h.fixtureBank('refund', 'public-bank', { amount_abs: '20', posted_date: '2026-06-07' })] };
  const result = await h.run(); assert.equal(result.status, 200, result.body.error);
  assert.equal(result.body.report.cash.totals.known_bank_net_cents, -8000);
  assert.equal(result.body.report.cash.rows.length, 2);
  assert.equal(result.body.report.cash.wireGroups[0].uncategorized_cents, 4000);
});

test('history scope filters output while allowing full-period costing inputs and authorized 2025 accounts', async () => {
  const cell = (id, date) => ({ invoice_id: id, line_id: id + '-line', invoice: id, invoice_date: date,
    goods_revenue: 100, transport_revenue: 0, base_cost: 10, commission: 0, inbound_allowance: 0,
    brokerage: 0, bonded: 0, trucking_cost: 0, freight_cost: 0, profit: 90, goods_profit: 90, transport_profit: 0 });
  const cells = [cell('old-invoice', '2025-01-05'), cell('pre-window-invoice', '2026-06-05'),
    cell('visible-invoice', '2026-06-15'), cell('later-invoice', '2026-07-01')];
  const h = harness({ floor: '2026-06-10', assembledCells: cells }), result = await h.run({ date_from: '2025-01-01' });
  assert.equal(result.status, 200, result.body.error);
  assert.equal(result.body.report.scope.from, '2026-06-10'); assert.equal(result.body.report.scope.history_limited, true);
  assert.equal(h.calls.find(c => c.kind === 'period').body.from, '2026-06-10');
  const output = JSON.stringify(result.body);
  for (const id of ['old-invoice', 'pre-window-invoice', 'later-invoice']) assert(!output.includes(id), id);
  assert(output.includes('visible-invoice'));
  assert.equal(result.body.report.profitability.totals.revenue_cents, 10000);
  assert(h.calls.find(c => c.table === 'bank_transactions').ops.some(op => op[0] === 'or' && op[1].includes('posted_date.gte.2026-06-10')));
  assert.equal((await harness({ floor: '2026-07-01' }).run()).status, 403);
  const full = await harness().run({ date_from: '2025-01-01', date_to: '2026-06-30' });
  assert.equal(full.status, 200); assert.equal(full.body.report.coverage.byAccountMonth.length, 18);
});

test('1003 report option reaches the actual engine without filtering source reads or writing', async () => {
  const cell = release => ({ invoice_id: 'inv-' + release, line_id: 'line-' + release, invoice: release,
    invoice_date: '2026-06-15', release, goods_revenue: 100, transport_revenue: 0, base_cost: 10,
    commission: 0, inbound_allowance: 0, brokerage: 0, bonded: 0, trucking_cost: 0, freight_cost: 0,
    profit: 90, goods_profit: 90, transport_profit: 0 });
  const h = harness({ assembledCells: [cell('1003-1'), cell('1002-2')] });
  const off = await h.run(), on = await h.run({ exclude_1003: true });
  assert.equal(off.status, 200); assert.equal(on.status, 200, on.body.error);
  assert.equal(off.body.report.settings.exclude1003, false);
  assert.equal(on.body.report.settings.exclude1003, true);
  assert.equal(off.body.report.profitability.totals.total_sales_cents, 20000);
  assert.equal(on.body.report.profitability.totals.total_sales_cents, 10000);
  assert(on.body.report.profitability.rows.some(row => row.release === '1003-1' && row.release_scope_excluded));
  assert.deepEqual(on.body.report.cash, off.body.report.cash);
  assert.deepEqual(h.writers, []);
  const invalid = harness();
  assert.equal((await invalid.run({ exclude_1003: 'yes' })).status, 400);
  assert(!invalid.calls.some(call => call.kind === 'period' || call.kind === 'profitability-loader'));
});

test('no date-change grant enforces June floor and prevents future dates', async () => {
  const h = harness({ denies: ['accounting.change_dates'] });
  const result = await h.run({ date_from: '2025-01-01', date_to: '2029-01-01' });
  assert.equal(result.status, 200, result.body.error);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  assert.equal(result.body.report.scope.from, '2026-06-01'); assert.equal(result.body.report.scope.to, today);
});

test('posted-date predicate includes boundary crossings, excludes pending/duplicates from totals', async () => {
  const h = harness(); h.state.tables = { bank_transactions: [
    h.fixtureBank('before-transaction', 'public-bank', { date: '2026-05-31', posted_date: '2026-06-01' }),
    h.fixtureBank('after-posting', 'public-bank', { date: '2026-06-30', posted_date: '2026-07-01' }),
    h.fixtureBank('fallback', 'public-bank', { posted_date: null }), h.fixtureBank('pending', 'public-bank', { pending: true }),
    h.fixtureBank('duplicate', 'public-bank', { review_status: 'duplicate' }),
  ] };
  const result = await h.run(); assert.equal(result.status, 200, result.body.error);
  const row = result.body.report.coverage.byAccount[0];
  assert.equal(row.count, 2); assert.equal(row.fallbackDateCount, 1); assert.equal(row.pendingCount, 1); assert.equal(row.duplicateCount, 1);
  assert.equal(result.body.report.cash.totals.known_bank_receipts_cents, 2000);
  assert(result.body.report.cash.rows.filter(r => r.sourceId === 'pending' || r.sourceId === 'duplicate').every(r => r.included === false));
  assert(!JSON.stringify(result.body).includes('after-posting'));
});

test('source, masked period, mismatched boundaries and raw-bill query failures never return partial success', async () => {
  for (const [options, expected] of [[{ sourceError: true }, 503], [{ loaded: { setup_needed: true } }, 503],
    [{ loaded: { billsNote: 'unavailable', input: {} } }, 503], [{ periodError: 502 }, 502], [{ periodMalformed: true }, 503],
    [{ periodOverrides: { totals_masked: true } }, 403], [{ periodOverrides: { revenue_restricted: true } }, 403],
    [{ periodOverrides: { rows_visible: false } }, 403], [{ periodOverrides: { vis: { fin: false, inv: true } } }, 403],
    [{ periodOverrides: { from: '2025-01-01' } }, 503], [{ queryError: { table: 'vendor_bills', start: 0 } }, 503],
    [{ queryError: { table: 'bank_transaction_splits' } }, 503], [{ queryError: { table: 'vendor_bill_payments' } }, 503],
    [{ queryError: { table: 'expense_categories' } }, 503], [{ queryError: { table: 'company_bill_links' } }, 503]]) {
    const h = harness(options), result = await h.run(); assert.equal(result.status, expected, JSON.stringify(options)); assert.equal(result.body.report, undefined);
  }
});

test('warehouse-cost failure returns no report or supplemental reads even when sibling period read starts', async () => {
  const h = harness({ loaded: { input: { bills: [], warehouseRows: [] }, billsNote: null,
    whNote: 'Warehouse shipping costs could not be read: synthetic failure.' } });
  const result = await h.run();
  assert.equal(result.status, 503);
  assert.equal(result.body.ok, false);
  assert.equal(result.body.report, undefined);
  assert.match(result.body.error, /Warehouse shipment costs could not be verified/);
  assert(!h.calls.some(call => ['assemble', 'project'].includes(call.kind)));
  assert(h.calls.some(call => call.kind === 'period'));
  assert(!h.calls.some(call => call.table === 'bank_transactions'));
});

test('a later failed bank page propagates rather than producing a truncated report', async () => {
  const h = harness({ queryError: { table: 'bank_transactions', start: 1000 } });
  h.state.tables = { bank_transactions: Array.from({ length: 1001 }, (_, n) => h.fixtureBank('row-' + String(n).padStart(4, '0'), 'public-bank')) };
  const result = await h.run(); assert.equal(result.status, 503); assert.equal(result.body.report, undefined);
  assert.match(result.body.error, /page 2/);
});

test('cashReportRequest rejects malformed dates, currencies, mutation actions and nonboolean switches', () => {
  const { cashReportRequest } = harness().load(REQUEST);
  for (const body of [null, [], { action: 'save' }, { date_from: '2026-02-30' }, { date_from: '2026-06-30', date_to: '2026-06-01' },
    { currency: 'EUR' }, { include_ktc: 'false' }, { include_nexttrade: 1 }, { include_nexttrade_sales: null }, { date_from: '2018-01-01' }]) assert.throws(() => cashReportRequest(body, '2026-06-30'));
  assert.deepEqual(cashReportRequest({}, '2026-06-30'), { from: '2026-06-01', to: '2026-06-30', currency: 'USD', includeKtc: true, includeNexttrade: false, includeNexttradeSales: false, exclude1003: false });
});

test('readReportResponse preserves failure status and rejects unreadable/failed payloads', async () => {
  const h = harness(), { readReportResponse } = h.load(REQUEST);
  for (const [response, status] of [[Response.json({ error: 'denied' }, { status: 403 }), 403], [Response.json({ ok: false }), 503]]) {
    await assert.rejects(readReportResponse(async () => response, h.request(), 'Source'), error => error.status === status);
  }
  await assert.rejects(readReportResponse(async () => new Response('broken'), h.request(), 'Source'), /unreadable/);
  assert.deepEqual(await readReportResponse(async () => Response.json({ ok: true, rows: [] }), h.request(), 'Source'), { ok: true, rows: [] });
});

test('confirmedCostDb scopes validated undisputed USD bills without altering unrelated queries', async () => {
  const h = harness(), { confirmedCostDb } = h.load(SOURCE), wrapped = confirmedCostDb(h.db);
  await wrapped.from('vendor_bills').select('id');
  const bill = h.calls.find(c => c.table === 'vendor_bills');
  assert(bill.ops.some(op => op[0] === 'eq' && op[1] === 'currency' && op[2] === 'USD'));
  assert(bill.ops.some(op => op[0] === 'eq' && op[1] === 'validation_status' && op[2] === 'validated'));
  assert(bill.ops.some(op => op[0] === 'or' && op[1] === 'disputed.is.null,disputed.eq.false'));
  assert(bill.ops.some(op => op[0] === 'or' && op[1].includes('wave_business_id.eq.' + h.business)));
  await wrapped.from('accounting_invoices').select('id');
  const invoice = h.calls.find(c => c.table === 'accounting_invoices');
  assert.deepEqual(invoice.ops, [], 'Invoice eligibility belongs to the shared profitability loader/assembler');
  await wrapped.from('bank_transactions').select('id');
  assert.deepEqual(h.calls.find(c => c.table === 'bank_transactions').ops, []);
  assert.deepEqual(h.writers, []);
});

test('active invoices are not suppressed by approval draft or Wave draft bookkeeping states', async () => {
  const h = harness(); h.state.tables = { accounting_invoices: [
    { id: 'approval-draft', record_status: 'active', currency: 'USD', approval_status: 'draft', wave_status: null },
    { id: 'wave-draft', record_status: 'active', currency: 'USD', approval_status: null, wave_status: 'DRAFT' },
    { id: 'null-states', record_status: 'active', currency: 'USD', approval_status: null, wave_status: null },
    { id: 'reviewed', record_status: 'active', currency: 'USD', approval_status: 'approved', wave_status: 'SENT' },
  ] };
  const { confirmedCostDb } = h.load(SOURCE);
  const result = await confirmedCostDb(h.db).from('accounting_invoices').select('id');
  assert.deepEqual(result.data.map(row => row.id), ['approval-draft', 'wave-draft', 'null-states', 'reviewed']);
});

test('report reads attached supplier fee evidence and still exposes the original vendor-payment bill', async () => {
  const h = harness({ realProfitability: true });
  const active = { id: 'inspection', bill_number: '14481', bill_date: '2026-06-02', bill_type: 'supplier',
    category: 'vendor_payment', release_number: '1001-1567', total_amount: 2831, record_status: 'active',
    validation_status: 'pending', currency: 'USD', disputed: false, wave_business_id: h.business, attachment_path: 'private/bill.pdf' };
  h.state.tables = { vendor_bills: [active, { ...active, id: 'void-inspection', record_status: 'void' }],
    vendor_bill_lines: [
      { id: 'charge', bill_id: active.id, line_kind: 'charge', description: 'Cambridge Rewinding & Inspection Fee', amount: 441 },
      { id: 'other', bill_id: active.id, line_kind: 'item', description: 'Other supplier costs', amount: 2390 },
    ] };
  const pending = await h.run();
  assert.equal(pending.status, 200, pending.body.error);
  assert.equal(pending.body.report.profitability.rows.find(row => row.id === 'bill-fee:inspection').status, 'fee_review');
  active.validation_status = 'validated';
  active.disputed = true;
  const disputed = await h.run();
  assert.equal(disputed.status, 200, disputed.body.error);
  assert.equal(disputed.body.report.profitability.rows.find(row => row.id === 'bill-fee:inspection').status, 'disputed_bill');
  assert.equal(disputed.body.report.profitability.totals.operating_expenses_cents, 0);
  active.disputed = false;
  const validated = await h.run();
  assert.equal(validated.status, 200, validated.body.error);
  const profit = validated.body.report.profitability;
  assert.equal(profit.totals.operating_expenses_cents, 44100);
  assert.equal(profit.rows.find(row => row.id === 'bill:inspection').source_amount_cents, 239000);
  assert.equal(profit.rows.find(row => row.id === 'bill-fee:inspection').bill_id, active.id);
  assert.equal(JSON.stringify(validated.body).includes(active.attachment_path), false);
  h.state.tables.bank_transactions = [h.fixtureBank('prior-rtm-wire', 'public-bank', {
    date: '2026-05-28', posted_date: '2026-05-29', direction: 'out', amount_abs: 2831, third_party_payer: 'RTM',
  })];
  h.state.periodOverrides.spending = { party_funds: [{ party: 'RTM Capital', transfers: [{
    id: 'prior-rtm-wire', lifetime_rows: [{ payment_id: 'paid', bill_id: active.id, portion: 2831, bill_total: 2831 }],
  }] }] };
  const funded = await h.run();
  assert.equal(funded.status, 200, funded.body.error);
  const linkedFee = funded.body.report.profitability.rows.find(row => row.id === 'bill-fee:inspection');
  assert.equal(linkedFee.status, 'reviewed_bill');
  assert.equal(linkedFee.report_contribution_cents, 44100, 'Funding does not erase the bill-month expense');
  assert.equal(funded.body.report.profitability.totals.operating_expenses_cents, 44100);
  assert.equal(funded.body.report.cash.totals.bank_payments_cents, 0);
  assert.equal(funded.body.report.cash.wireGroups.length, 0);
  h.state.tables.bank_transactions[0].account_id = 'private-bank';
  const hidden = await h.run();
  assert.equal(hidden.body.report.profitability.rows.find(row => row.id === 'bill-fee:inspection').report_contribution_cents, 44100);
  assert.equal(JSON.stringify(hidden.body).includes('prior-rtm-wire'), false);
  assert.equal(h.writers.length, 0);
});

test('later unvalidated operating bills explain RTM funding without moving bill expense into the funding month', async () => {
  const h = harness({ realProfitability: true });
  const wire = h.fixtureBank('june-funding', 'public-bank', { direction: 'out', amount_abs: 10000,
    third_party_payer: 'RTM', classification: 'professional_fees' });
  const future = { id: 'july-office', bill_number: 'JULY-OFFICE', vendor_name: 'Office supplier', bill_date: '2026-07-01',
    total_amount: 6000, category: 'rent', record_status: 'active', validation_status: 'pending', currency: 'USD',
    wave_business_id: h.business, disputed: false };
  h.state.tables = { bank_transactions: [wire], vendor_bills: [future] };
  h.state.periodOverrides.spending = { party_funds: [{ party: 'RTM', transfers: [{ id: wire.id,
    lifetime_rows: [{ payment_id: 'july-pay', bill_id: future.id, portion: 4000, bill_total: 6000, paid_date: '2026-07-05' }],
    lifetime_fee_rows: [], approved_bill_rows: [] }] }] };
  for (const validation_status of ['pending', 'validated']) {
    future.validation_status = validation_status;
    const result = await h.run();
    assert.equal(result.status, 200, result.body.error);
    const report = result.body.report;
    assert.equal(report.profitability.totals.operating_expenses_cents, 600000);
    assert.equal(report.cash.totals.bank_payments_cents, 1000000);
    assert.equal(report.cash.wireGroups[0].cost_overlap_cents, 400000);
    const part = report.cash.wireGroups[0].rows.find(row => row.bill_id === future.id);
    assert.equal(part.bill_unfunded_cents, 200000);
    assert.equal(part.cost_coverage[0].outside_period, true);
    assert.equal(report.profitability.rows.some(row => row.id === 'bill:' + future.id), false);
    assert.equal(h.writers.length, 0);
  }
  const linkedReads = h.calls.filter(call => call.table === 'vendor_bills' && call.ops?.some(op => op[0] === 'in' && op[1] === 'id'));
  assert(linkedReads.length > 0);
  assert(linkedReads.every(call => call.ops.some(op => op[0] === 'or' && op[1].includes(h.business))));
  future.disputed = true;
  const disputed = await h.run();
  assert.equal(disputed.body.report.cash.wireGroups[0].cost_overlap_cents, 0);
  assert.equal(disputed.body.report.cash.wireGroups[0].provisional_fee_cents, 1000000);
  wire.account_id = 'private-bank';
  const hidden = await h.run();
  assert.equal(JSON.stringify(hidden.body).includes('JULY-OFFICE'), false);
});

function rtmSupplierHistoryFixture({ itemizedFee = false, billDate = '2026-05-02', invoiceDate = '2026-05-05', floor = null } = {}) {
  const h = harness({ realProfitability: true, floor });
  const { nameKey } = h.load('src/lib/profitability.js');
  const bill = { id: 'history-supplier', bill_number: 'HISTORY-SUPPLIER', vendor_name: 'Synthetic supplier',
    bill_date: billDate, currency: 'USD', wave_business_id: h.business, record_status: 'active',
    validation_status: 'pending', disputed: false, bill_type: 'supplier', shipment_direction: 'outbound',
    release_number: '1002-1', category: 'purchase', total_amount: 1000, attachment_path: 'synthetic/history-bill.pdf' };
  const purchased = itemizedFee ? 800 : 1000;
  h.state.tables = {
    vendor_bills: [bill], bank_transactions: [],
    accounting_invoices: [{ id: 'history-invoice', invoice_number: 'HISTORY-INVOICE', invoice_date: invoiceDate,
      release_number: '1002-1', record_status: 'active', currency: 'USD', wave_business_id: h.business, accounting_customer_id: 'customer' }],
    accounting_invoice_items: [{ id: 'history-line', invoice_id: 'history-invoice', description: 'Plastic film', quantity: 800, unit_price: 10 }],
    accounting_customers: [{ id: 'customer', company_name: 'Synthetic customer' }],
    pl_product_groups: [{ id: 'film', display_name: 'Plastic film', active: true }],
    pl_group_names: ['invoice', 'bill'].map(source => ({ id: source, group_id: 'film', source,
      name_key: nameKey('Plastic film'), raw_name: 'Plastic film', active: true })),
    pl_line_units: [{ invoice_item_id: 'history-line', unit: 'lb' }],
    pl_group_costs: [{ group_id: 'film', cost_per_lb: 1, commission_per_lb: 0 }],
    pl_invoice_terms: [{ invoice_id: 'history-invoice', basis: 'EXW', shipping_terms: 'EXW' }],
    vendor_bill_lines: [{ id: 'history-purchase-line', bill_id: bill.id, line_kind: 'item', description: 'Plastic film',
      qty: purchased, unit: 'lb', cost_amount: purchased, commission_amount: 0, amount: purchased },
    ...(itemizedFee ? [{ id: 'history-fee-line', bill_id: bill.id, line_kind: 'charge',
      description: 'Cambridge Rewinding & Inspection Fee', amount: 200 }] : [])],
  };
  const transfers = [];
  h.state.periodOverrides.spending = { party_funds: [{ party: 'RTM', transfers }] };
  function addFunding(id, date, amount, extra = {}) {
    h.state.tables.bank_transactions.push(h.fixtureBank(id, 'public-bank', { date, posted_date: date,
      direction: 'out', amount_abs: amount, third_party_payer: 'RTM', classification: 'vendor_payment',
      wave_category_name: null, linked_id: null, linked_type: null, ...extra }));
    const transfer = { id, lifetime_rows: [{ payment_id: 'payment-' + id, bill_id: bill.id, portion: amount,
      bill_total: bill.total_amount, paid_date: date }], lifetime_fee_rows: [], approved_bill_rows: [] };
    transfers.push(transfer);
    return transfer;
  }
  return { h, bill, addFunding };
}

async function rtmHistoryReport(h, from, to) {
  const result = await h.run({ date_from: from, date_to: to });
  assert.equal(result.status, 200, result.body.error);
  assert.deepEqual(h.writers, []);
  return result.body.report;
}

function rtmHistoryMoney(report) {
  const sum = key => report.cash.wireGroups.reduce((total, wire) => {
    assert(Number.isSafeInteger(wire[key]), key + ' must remain known');
    return total + wire[key];
  }, 0);
  return { overlap: sum('cost_overlap_cents'), fees: sum('provisional_fee_cents'),
    expenses: report.profitability.totals.known_operating_expenses_cents, cash: report.cash.totals.bank_payments_cents };
}

test('RTM history: separate funding months share one supplier coverage budget before and after validation', async () => {
  const { h, bill, addFunding } = rtmSupplierHistoryFixture();
  addFunding('a-june-funding', '2026-06-10', 500);
  addFunding('b-july-funding', '2026-07-10', 500);
  const states = {};
  for (const status of ['pending', 'validated']) {
    bill.validation_status = status;
    states[status] = [];
    for (const [from, to] of [['2026-06-01', '2026-06-30'], ['2026-07-01', '2026-07-31'], ['2026-06-01', '2026-07-31']]) {
      const report = await rtmHistoryReport(h, from, to);
      states[status].push(rtmHistoryMoney(report));
      assert.equal(report.cash.wireGroups.reduce((total, wire) => total + wire.inventory_funding_cents, 0),
        to === '2026-06-30' ? 0 : 20000, 'The remaining 200 lb are stock funding, not a fee or sold cost');
    }
  }
  assert.deepEqual(states.pending, states.validated, 'Validation cannot expand the represented $800 cost');
  for (const [status, [june, july, combined]] of Object.entries(states)) {
    assert.equal(june.overlap + july.overlap, combined.overlap, status + ': separate months must not reuse cost coverage');
    assert.equal(june.expenses + july.expenses, combined.expenses, status + ': stock funding must not become a monthly expense');
    assert.equal(june.fees + july.fees, combined.fees);
    assert.equal(june.cash + july.cash, combined.cash);
    assert.deepEqual([june, july, combined], [
      { overlap: 50000, fees: 0, expenses: 0, cash: 50000 },
      { overlap: 30000, fees: 0, expenses: 0, cash: 50000 },
      { overlap: 80000, fees: 0, expenses: 0, cash: 100000 },
    ]);
  }
});

test('RTM history: off-month itemized supplier fee moves from provisional funding to bill cost only once', async () => {
  const { h, bill, addFunding } = rtmSupplierHistoryFixture({ itemizedFee: true });
  addFunding('june-itemized-funding', '2026-06-10', 1000);
  const states = {};
  for (const status of ['pending', 'validated']) {
    bill.validation_status = status;
    const reports = [];
    for (const [from, to] of [['2026-05-01', '2026-05-31'], ['2026-06-01', '2026-06-30'], ['2026-05-01', '2026-06-30']]) {
      reports.push(await rtmHistoryReport(h, from, to));
    }
    states[status] = reports.map(rtmHistoryMoney);
    const fee = reports[0].profitability.rows.find(row => row.id === 'bill-fee:' + bill.id);
    assert.equal(fee.included, status === 'validated');
    assert.equal(fee.status, status === 'validated' ? 'reviewed_bill' : 'fee_review');
    assert.equal(reports[1].profitability.rows.some(row => row.id === fee.id), false, 'May bill expense must not move into June');
    assert.equal(JSON.stringify(reports).includes(bill.attachment_path), false);
  }
  assert.equal(states.pending[2].expenses, states.validated[2].expenses, 'Validation reclassifies the same $200, not another expense');
  assert.equal(states.pending[2].cash, states.validated[2].cash);
  for (const [status, [may, june, combined]] of Object.entries(states)) {
    assert.equal(may.expenses + june.expenses, combined.expenses, status + ': separate months must not duplicate the itemized $200 fee');
    assert.equal(may.overlap + june.overlap, combined.overlap);
    assert.equal(may.fees + june.fees, combined.fees);
    assert.equal(may.cash + june.cash, combined.cash);
    const validated = status === 'validated';
    assert.deepEqual(may, { overlap: 0, fees: 0, expenses: validated ? 20000 : 0, cash: 0 });
    assert.deepEqual(june, { overlap: validated ? 100000 : 80000, fees: validated ? 0 : 20000,
      expenses: validated ? 0 : 20000, cash: 100000 });
    assert.deepEqual(combined, { overlap: validated ? 100000 : 80000, fees: validated ? 0 : 20000, expenses: 20000, cash: 100000 });
  }
});

for (const scope of ['authorized', 'private', 'history']) {
  test('RTM history: additional ' + scope + ' funding obeys eligibility without exposing off-period records', async () => {
    const { h, bill, addFunding } = rtmSupplierHistoryFixture({ billDate: '2026-07-02', invoiceDate: '2026-07-05',
      floor: scope === 'history' ? '2026-07-01' : null });
    const priorId = 'a-' + scope + '-prior-wire';
    const prior = addFunding(priorId, '2026-06-10', 500, scope === 'private' ? { account_id: 'private-bank' } : {});
    addFunding('b-visible-august-wire', '2026-08-10', 500);
    // This second bill is reachable only through the additional funding row.
    const extraBill = { ...bill, id: scope + '-prior-only-bill', bill_number: scope + '-PRIOR-ONLY-BILL',
      bill_date: '2026-07-03', bill_type: 'expense', release_number: null, category: 'rent', total_amount: 20 };
    h.state.tables.vendor_bills.push(extraBill);
    h.state.tables.bank_transactions[0].amount_abs = 520;
    prior.lifetime_rows.push({ payment_id: scope + '-prior-only-payment', bill_id: extraBill.id, portion: 20, bill_total: 20 });
    for (const status of ['pending', 'validated']) {
      bill.validation_status = status;
      const report = await rtmHistoryReport(h, '2026-08-01', '2026-08-31');
      assert.deepEqual(rtmHistoryMoney(report), { overlap: scope === 'authorized' ? 30000 : 50000,
        fees: 0, expenses: 0, cash: 50000 });
      assert.equal(report.cash.wireGroups[0].inventory_funding_cents, scope === 'authorized' ? 20000 : 0,
        'Only the authorized prior payment consumes the sold-cost budget; remaining evidenced stock is not a fee');
      assert.deepEqual(report.cash.wireGroups.map(wire => wire.id), ['b-visible-august-wire']);
      const output = JSON.stringify(report);
      for (const hidden of [priorId, 'payment-' + priorId, scope + '-prior-only-payment', 'private-bank', 'PRIVATE ACCOUNT']) {
        assert.equal(output.includes(hidden), false, hidden + ' must not appear in the displayed report');
      }
      if (scope !== 'authorized') {
        for (const hidden of [extraBill.id, extraBill.bill_number]) assert.equal(output.includes(hidden), false, hidden);
      }
    }
    const bankReads = h.calls.filter(call => call.kind === 'query' && call.table === 'bank_transactions'
      && call.ops.some(op => op[0] === 'in' && op[1] === 'id' && op[2].includes(priorId)));
    assert(bankReads.length > 0, 'Exercise the additional-funding read, not only the period transaction filter');
    assert(bankReads.every(call => call.ops.some(op => op[0] === 'eq' && op[1] === 'wave_business_id' && op[2] === h.business)));
    if (scope !== 'authorized') {
      const extraBillReads = h.calls.filter(call => call.kind === 'query' && call.table === 'vendor_bills'
        && call.ops.some(op => op[0] === 'in' && op[1] === 'id' && op[2].includes(extraBill.id)));
      assert.equal(extraBillReads.length, 0, 'Ineligible funding must not expand the historical linked-bill lookup');
    }
  });
}

test('real loader uses provisional bills and rechecks unchanged or corrected validated amounts without duplication', async () => {
  const h = harness({ realProfitability: true });
  const invoice = (id, extra = {}) => ({ id, invoice_number: id, invoice_date: '2026-06-10',
    record_status: 'active', approval_status: 'draft', currency: 'USD', wave_business_id: h.business,
    release_number: '1002-1', total_amount: 99999, ...extra });
  h.state.tables = {
    accounting_invoices: [invoice('draft-with-order'), invoice('wave-draft', { wave_status: 'DRAFT' }),
      invoice('july', { invoice_date: '2026-07-01', release_number: '1002-2' }),
      ...['void', 'cancelled', 'archived', 'deleted'].map(record_status => invoice(record_status, { record_status })),
      invoice('cad', { currency: 'CAD' }), invoice('egypt', { wave_business_id: 'other-business', source: 'clickbooks' })],
    accounting_invoice_items: ['draft-with-order', 'wave-draft', 'july', 'void', 'cancelled', 'archived', 'deleted', 'cad', 'egypt']
      .map(id => ({ id: id + '-line', invoice_id: id, description: 'Paper rolls', quantity: 1000, unit_price: 2.123456 })),
    pl_line_units: ['draft-with-order', 'wave-draft', 'july'].map(id => ({ invoice_item_id: id + '-line', unit: 'lb' })),
    pl_invoice_terms: ['draft-with-order', 'wave-draft'].map(id => ({ invoice_id: id, basis: 'CNF', shipping_terms: 'CNF_INCLUDED' })),
    vendor_bills: [{ id: 'unreviewed-shipping', bill_number: 'F1', bill_date: '2026-06-01', bill_type: 'shipping',
      shipment_direction: 'outbound', release_number: '1002-1', total_amount: 600, record_status: 'active',
      validation_status: 'pending', currency: 'USD', disputed: false, wave_business_id: h.business }],
  };
  // Use the actual legacy loader and assembler, not the route stubs.
  const { loadProfitabilityInput } = h.load('src/lib/profitability-load-server.js');
  const { assembleProfitability } = h.load('src/lib/profitability-assemble.js');
  const raw = await loadProfitabilityInput(h.db);
  const legacy = assembleProfitability({ ...raw.input, date_from: '2026-06-01', date_to: '2026-06-30' });
  const { loadCashProfitability } = h.load(SOURCE);
  const source = await loadCashProfitability(h.db, { from: '2026-06-01', to: '2026-06-30' });
  const { buildProfitabilityCashFlow } = h.load('src/lib/profitability-cash-flow.js');
  const report = buildProfitabilityCashFlow({ profitability: source }, { from: '2026-06-01', to: '2026-06-30', currency: 'USD' });
  const total = report.profitability.totals;
  const cents = key => legacy.cells.reduce((n, c) => n + Math.round(c[key] * 100), 0);
  assert.deepEqual([...new Set(legacy.cells.map(c => c.invoice_id))].sort(), ['draft-with-order', 'wave-draft']);
  assert.equal(total.goods_revenue_cents, cents('goods_revenue'));
  assert.equal(total.transport_revenue_cents, cents('transport_revenue'));
  assert.equal(total.revenue_cents, 424692, 'Rounded invoice lines, not the unrelated header or collections');
  assert.equal(total.goods_revenue_cents + total.transport_revenue_cents, total.revenue_cents);
  assert.equal(total.transport_revenue_cents, 0, 'Included CNF freight is a cost, not customer-billed shipping');
  assert.equal(cents('cnf_shipping_cost'), 60000, 'Legacy source allocates shipping cost by weight');
  assert.equal(total.cnf_shipping_cost_cents, 60000, 'Existing unreviewed bill replaces estimate provisionally');
  assert.equal(total.unreviewed_bill_cost_cents, 60000);
  assert.equal(total.confirmed_cost_cents, 0);
  assert(source.cells.filter(c => c.invoice_date.startsWith('2026-06')).every(c => (c.outbound_bills || []).some(b => b.bill_id === 'unreviewed-shipping')));
  assert.deepEqual(report.monthly[0].profitability, total);
  h.state.tables.vendor_bills[0].validation_status = 'validated';
  const validated = buildProfitabilityCashFlow({ profitability: await loadCashProfitability(h.db, { floor: null }) }, { from: '2026-06-01', to: '2026-06-30', currency: 'USD' });
  assert.equal(validated.profitability.totals.cnf_shipping_cost_cents, 60000);
  assert.equal(validated.profitability.totals.unreviewed_bill_cost_cents, 0);
  assert.equal(validated.profitability.totals.confirmed_cost_cents, 60000);
  assert.notEqual(validated.revision, report.revision);
  h.state.tables.vendor_bills[0].total_amount = 700;
  const corrected = buildProfitabilityCashFlow({ profitability: await loadCashProfitability(h.db, { floor: null }) }, { from: '2026-06-01', to: '2026-06-30', currency: 'USD' });
  assert.equal(corrected.profitability.totals.cnf_shipping_cost_cents, 70000);
  assert.equal(corrected.profitability.totals.confirmed_cost_cents, 70000);
  assert.notEqual(corrected.revision, validated.revision);
  h.state.tables.vendor_bills[0].validation_status = 'pending';
  const reopened = buildProfitabilityCashFlow({ profitability: await loadCashProfitability(h.db, { floor: null }) }, { from: '2026-06-01', to: '2026-06-30', currency: 'USD' });
  assert.equal(reopened.profitability.totals.cnf_shipping_cost_cents, 70000);
  assert.equal(reopened.profitability.totals.unreviewed_bill_cost_cents, 70000);
  assert.equal(reopened.profitability.totals.confirmed_cost_cents, 0);
  h.state.tables.vendor_bills[0].record_status = 'void';
  const voided = buildProfitabilityCashFlow({ profitability: await loadCashProfitability(h.db, { floor: null }) }, { from: '2026-06-01', to: '2026-06-30', currency: 'USD' });
  assert.equal(voided.profitability.totals.cnf_shipping_cost_cents, null, 'Voided bill is not retained as a known cost');
  assert.equal(voided.profitability.totals.goods_revenue_cents, total.goods_revenue_cents);
  assert.deepEqual(h.writers, []);
});

test('split and payment-link reads are bounded to authorized bank IDs and payment links use the payroll wrapper', async () => {
  const h = harness(); h.state.tables = {
    bank_transaction_splits: [
      { id: 'public-split', bank_transaction_id: 'public-row', split_amount: 10, category: 'sales' },
      { id: 'private-split', bank_transaction_id: 'private-row', split_amount: 9999, category: 'private-category' },
      { id: 'orphan-split', bank_transaction_id: 'unknown-row', split_amount: 9999, category: 'orphan-category' },
    ],
    vendor_bill_payments: [{ id: 'private-payroll-payment', bank_transaction_id: 'public-row', bill_id: 'payroll-bill', amount: 9999, voided: false }],
  };
  const result = await h.run(); assert.equal(result.status, 200, result.body.error);
  for (const table of ['bank_transaction_splits', 'vendor_bill_payments']) {
    const queries = h.calls.filter(c => c.kind === 'query' && c.table === table); assert.equal(queries.length, 1);
    assert(queries.every(c => c.ops.some(op => op[0] === 'in' && op[1] === 'bank_transaction_id' && JSON.stringify(op[2]) === '["public-row"]')));
  }
  assert(h.calls.some(c => c.kind === 'payroll-wrapper' && c.table === 'vendor_bill_payments'));
  assert(h.calls.find(c => c.kind === 'query' && c.table === 'vendor_bill_payments').ops.some(op => op[0] === 'notIn' && op[1] === 'bill_id'));
  const categories = h.calls.find(c => c.table === 'expense_categories'); assert.equal(categories.columns, 'key,label,kind');
  const output = JSON.stringify(result.body);
  for (const hidden of ['private-split', 'orphan-split', 'private-payroll-payment', 'private-category', 'orphan-category']) assert(!output.includes(hidden), hidden);
});

test('independent report reads overlap after gates and never write data', async () => {
  let releaseOrder;
  let orderStarted = false;
  const held = new Promise(resolve => { releaseOrder = resolve; });
  const h = harness({
    onOrderRead: async () => { orderStarted = true; await held; },
    onPeriodRead: async () => { assert(orderStarted); releaseOrder(); },
  });
  const result = await h.run();
  assert.equal(result.status, 200);
  assert.equal(result.body.report.refresh.mode, 'manual_button_only');
  assert.deepEqual(h.writers, []);
});

test('201 visible transactions are fetched in two bounded split/payment-link batches', async () => {
  const h = harness();
  const rows = Array.from({ length: 201 }, (_, n) => h.fixtureBank('bank-' + String(n).padStart(3, '0'), 'public-bank'));
  h.state.tables = { bank_transactions: rows };
  const result = await h.run(); assert.equal(result.status, 200, result.body.error);
  for (const table of ['bank_transaction_splits', 'vendor_bill_payments']) {
    const chunks = h.calls.filter(c => c.kind === 'query' && c.table === table).map(c => c.ops.find(op => op[0] === 'in')[2]);
    assert.deepEqual(chunks.map(ids => ids.length), [200, 1]);
    assert.deepEqual(chunks.flat(), rows.map(row => row.id));
  }
  assert.equal(result.body.report.coverage.byAccount[0].count, 201);
});

test('saved selections fail closed on read failure, not silently reverting to included', async () => {
  const h = harness({ queryError: { table: 'profitability_report_selections' } });
  const result = await h.run();
  assert.equal(result.status, 503);
  assert.match(result.body.error, /selections/i);
  assert(!h.calls.some(c => c.kind === 'profitability-loader'));
  assert.deepEqual(h.writers, []);
});

test('selection editing metadata is owner-only while saved decisions participate in revision', async () => {
  const h = harness();
  const doc = { company_id: 'KTC', basis: 'profitability', month: '2026-06', currency: 'USD', revision: 1,
    decisions: { categories: { rent: { included: false, revision: 1 } }, items: {} } };
  h.state.tables = { profitability_report_selections: [doc] };
  const before = await h.run();
  assert.equal(before.status, 200, before.body.error);
  assert.equal(before.body.report.can_manage_selections, false);
  assert.deepEqual(before.body.report.selection_preferences, []);
  assert.equal(before.body.report.profitability.totals.operating_expenses_cents, 0, 'Saved category exclusion applies for permitted staff too');
  doc.revision = 2; doc.decisions.categories.rent = { included: true, revision: 2 };
  const after = await h.run();
  assert.notEqual(before.body.report.revision, after.body.report.revision);
  assert.equal(after.body.report.profitability.totals.operating_expenses_cents, 2000, 'Reincluding the category restores its eligible bill');
  assert.equal(before.body.report.cash.totals.bank_net_cents, after.body.report.cash.totals.bank_net_cents, 'Profitability preferences do not change real cash');
  h.state.role = 'super_admin';
  const owner = await h.run();
  assert.equal(owner.status, 200, owner.body.error);
  assert.equal(owner.body.report.can_manage_selections, true);
  assert.equal(owner.body.report.selection_preferences[0].revision, 2);
  assert.deepEqual(h.writers, []);
});

test('all authorized KTC bank and credit accounts contribute coverage without an active-only filter', async () => {
  const h = harness();
  h.state.tables = {
    plaid_accounts: ['checking', 'savings', 'card', 'retired'].map(id => ({ plaid_account_id: id, name: id,
      type: id === 'card' ? 'credit' : 'depository', iso_currency: 'USD', wave_business_id: h.business, is_private: false, is_active: id !== 'retired' })),
    bank_transactions: ['checking', 'savings', 'card', 'retired'].map(id => h.fixtureBank(id + '-expense', id,
      { direction: 'out', amount_abs: 10, classification: 'rent', wave_category_name: 'Rent', linked_type: null, linked_id: null })),
  };
  const result = await h.run({ includeKtc: true });
  assert.equal(result.status, 200, result.body.error);
  assert.deepEqual(result.body.report.coverage.byAccount.map(a => a.accountId).sort(), ['card', 'checking', 'retired', 'savings']);
  assert.equal(result.body.report.coverage.byAccount.reduce((n, a) => n + a.count, 0), 4);
  assert.equal(result.body.report.coverage.unmappedAccountRows, 0);
  assert.deepEqual(h.writers, []);
});

test('fully mapped Hub accounts do not certify Wave coverage or trust child archive claims', async () => {
  const h = harness({ periodOverrides: { coverage: { complete: true, status: 'RECONCILED' },
    sourceEvidence: [{ source: 'wave_account_export', account_id: 'public-bank' }],
    wave_transactions: [{ id: 'unreconciled-wave-row', amount_abs: 9999 }] } });
  const result = await h.run();
  assert.equal(result.status, 200, result.body.error);
  const { coverage, warnings, cash } = result.body.report;
  assert.equal(coverage.unmappedAccountRows, 0);
  assert.equal(coverage.complete, false);
  assert.equal(coverage.status, 'NOT_VERIFIED');
  assert.equal(coverage.inventoryStatus, 'SUPPLIED_INVENTORY_NOT_INDEPENDENTLY_VERIFIED');
  assert.deepEqual(coverage.sourceScope, {
    ktcActivity: 'bank_transactions', accountInventory: 'plaid_accounts', waveLedger: 'NOT_LOADED_OR_RECONCILED',
    cashOnHand: { movementSource: 'bank_transactions', auditSource: 'cash_entries', auditRowsAdded: false },
  });
  const warning = warnings.filter(row => row.code === 'ktc_wave_coverage_unverified');
  assert.equal(warning.length, 1);
  assert.match(warning[0].message, /do not establish complete coverage or zero balances/);
  assert.equal(cash.totals.bank_net_cents, 1000);
  assert(!JSON.stringify(result.body.report).includes('unreconciled-wave-row'));
  assert(!h.calls.some(call => /^(wave_history|cash_entries|journals|journal_lines)/.test(call.table || '')));
});

test('authorized Cash on Hand uses bank movements once, not audit or shadow journal copies', async () => {
  const h = harness({ grants: [...GRANTS, 'bank.view_private'] });
  const cashId = 'manual-acct-cash-on-hand-us';
  h.state.tables = {
    plaid_accounts: [{ plaid_account_id: cashId, name: 'Cash on Hand', mask: 'CASH', type: 'cash', subtype: 'cash',
      iso_currency: 'USD', wave_business_id: h.business, is_private: true }],
    bank_transactions: [h.fixtureBank('cash-receipt', cashId, { amount_abs: 100, bank_source: 'Cash on Hand' }),
      h.fixtureBank('cash-expense', cashId, { direction: 'out', amount_abs: 30, bank_source: 'Cash on Hand',
        classification: 'rent', wave_category_name: 'Rent', linked_type: null, linked_id: null }),
      h.fixtureBank('voided-cash', cashId, { amount_abs: 999, review_status: 'duplicate', bank_source: 'Cash on Hand' })],
    cash_entries: [{ id: 'cash-audit', bank_transaction_id: 'cash-receipt', amount: 100 }],
    journals: [{ id: 'shadow-journal', source_kind: 'bank_transaction', source_id: 'cash-receipt' }],
  };
  const result = await h.run();
  assert.equal(result.status, 200, result.body.error);
  const { coverage, cash } = result.body.report;
  assert.equal(coverage.byAccount.length, 1);
  assert.equal(coverage.byAccount[0].count, 2);
  assert.equal(coverage.byAccount[0].duplicateCount, 1);
  assert.equal(cash.totals.bank_receipts_cents, 10000);
  assert.equal(cash.totals.bank_payments_cents, 3000);
  assert.equal(cash.totals.bank_net_cents, 7000);
  assert(!h.calls.some(call => ['cash_entries', 'journals'].includes(call.table)));
  assert.deepEqual(h.writers, []);

  h.state.grants = [...GRANTS];
  const restricted = await h.run();
  assert.equal(restricted.status, 200, restricted.body.error);
  for (const secret of [cashId, 'cash-receipt', 'cash-expense', 'voided-cash', 'Cash on Hand']) {
    assert(!JSON.stringify(restricted.body.report).includes(secret), secret);
  }
  assert.equal(restricted.body.report.coverage.byAccount.length, 0);
  assert.equal(restricted.body.report.coverage.unmappedAccountRows, 0);
});

test('empty authorized cash inventory remains unverified rather than a reconciled zero balance', async () => {
  const h = harness({ grants: [...GRANTS, 'bank.view_private'] });
  h.state.tables = {
    plaid_accounts: [{ plaid_account_id: 'manual-acct-cash-on-hand-us', name: 'Cash on Hand', mask: 'CASH', type: 'cash',
      iso_currency: 'USD', wave_business_id: h.business, is_private: true }],
    bank_transactions: [],
  };
  const result = await h.run();
  assert.equal(result.status, 200, result.body.error);
  const { coverage, cash } = result.body.report;
  assert.equal(coverage.byAccount[0].availability, 'NO_SUPPLIED_ACTIVITY');
  assert.equal(coverage.byAccount[0].status, 'NOT_VERIFIED');
  assert.equal(coverage.complete, false);
  assert.equal(cash.totals.opening_cash_cents, null);
  assert.equal(cash.totals.closing_cash_cents, null);
  assert(result.body.report.warnings.some(row => row.code === 'ktc_wave_coverage_unverified'));
});

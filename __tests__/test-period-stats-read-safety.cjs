// Synthetic data only. Exercise the real route and the installed SDK without network or writes.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
require(path.join(root, 'node_modules/sucrase/register'));
const { createClient } = require('@supabase/supabase-js');
const { FakeDb } = require('./fake-supabase');
const { createPeriodStatsReadSafety } = require('../src/lib/period-stats-read-safety');
const state = { db: null };
function stub(file, value) {
  const id = require.resolve(path.join(root, file));
  require.cache[id] = { id, filename: id, loaded: true, exports: value };
}
stub('src/lib/verified-caller.js', { verifiedCaller: async () => ({ userId: 'synthetic-user' }) });
stub('src/lib/server-permissions.js', {
  assertPermission: async () => ({ ok: true, ctx: { isSuperAdmin: true, mp: {}, deny: {} } }),
  loadUserPermissions: async () => ({ isSuperAdmin: true, mp: {}, deny: {} }),
  userHasPermission: () => true, SENSITIVE_PERMS: {},
});
const sdk = require.resolve('@supabase/supabase-js');
require.cache[sdk] = { id: sdk, filename: sdk, loaded: true, exports: { createClient: () => state.db } };
process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.invalid';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'synthetic';
const { US_WAVE_BUSINESS_ID: US } = require('../src/lib/business-of');
const { POST } = require('../src/app/api/accounting/bills/route');
function split(value) {
  const out = []; let depth = 0, start = 0;
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '(') depth++;
    if (value[i] === ')') depth--;
    if (value[i] === ',' && !depth) { out.push(value.slice(start, i)); start = i + 1; }
  }
  return out.concat(value.slice(start));
}
function matches(row, expression) {
  if (expression.startsWith('and(')) return split(expression.slice(4, -1)).every(part => matches(row, part));
  const [, key, op, raw] = /^([\w]+)\.(is|eq|neq|gte|lte|ilike)\.(.*)$/.exec(expression) || [];
  assert(key, expression);
  const value = raw === 'null' ? null : raw;
  if (op === 'is') return value === null ? row[key] == null : row[key] === value;
  if (row[key] == null) return false;
  if (op === 'eq') return row[key] === value;
  if (op === 'neq') return row[key] !== value;
  if (op === 'gte') return row[key] >= value;
  if (op === 'lte') return row[key] <= value;
  return String(row[key]).toLowerCase().includes(value.replaceAll('%', '').toLowerCase());
}
function bank(id, extra = {}) {
  return { id, wave_business_id: US, account_id: 'bank', direction: 'out', amount_abs: 10,
    iso_currency: 'USD', date: '2026-06-05', posted_date: '2026-06-05', pending: false,
    review_status: null, classification: 'rent', name: 'Synthetic charge', ...extra };
}
function world(options = {}) {
  const db = new FakeDb({}), calls = [], writes = [];
  db.t.expense_categories = [{ key: 'rent', label: 'Rent', kind: 'expense' }];
  db.t.bank_transactions = [bank('charge')];
  db.t.party_money_entries = [];
  db.rpcs.hub_party_funds_installed = () => ({ data: true, error: null });
  const from = db.from;
  db.from = table => {
    const q = from(table), exec = q.exec;
    q.or = function (expression) { this.filters.push(row => split(expression).some(part => matches(row, part))); return this; };
    q.exec = function () {
      if (this.op !== 'select') { writes.push(this.op); throw new Error('Unexpected write'); }
      calls.push({ table, range: this.rng, count: this.exactCount });
      const result = exec.call(this);
      return options.result ? options.result(table, this, result) : result;
    };
    return q;
  };
  state.db = db;
  return { db, calls, writes };
}
async function report(extra = {}) {
  const response = await POST(new Request('https://test.invalid/api', { method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'period_stats', from: '2026-06-01', to: '2026-06-30', ...extra }) }));
  return { status: response.status, body: await response.json() };
}
function refused(result, code, status = 503) {
  assert.equal(result.status, status, JSON.stringify(result.body));
  assert.equal(result.body.ok, false);
  assert.equal(result.body.code, code);
  for (const key of ['spending', 'invoices', 'bills', 'months', 'drills', 'paid_comparison']) assert.equal(result.body[key], undefined);
}
test('USD report preserves amounts, marks history unverified, and never writes', async () => {
  const { writes } = world();
  const result = await report();
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.spending.total_out, 10);
  assert.equal(result.body.currency, 'USD');
  assert.equal(result.body.spending.currency, 'USD');
  assert.equal(result.body.history_coverage.status, 'unverified');
  assert.equal(result.body.history_coverage.complete, false);
  assert.deepEqual(writes, []);
});
test('20,000 rows complete; 20,001 refuses before a silently capped report', async () => {
  for (const count of [20000, 20001]) {
    const { db, calls } = world();
    db.t.accounting_customers = Array.from({ length: count }, (_, i) => ({ id: String(i).padStart(6, '0') }));
    const result = await report();
    if (count === 20000) {
      assert.equal(result.status, 200, JSON.stringify(result.body));
      assert.equal(calls.filter(call => call.table === 'accounting_customers').length, 20);
    } else refused(result, 'PERIOD_STATS_READ_INCOMPLETE');
  }
});
test('whole invoice/payment/bill/payment readers and scoped bank source reject cap overflow', async () => {
  for (const table of ['accounting_invoices', 'accounting_invoice_payments', 'vendor_bills', 'vendor_bill_payments', 'bank_transactions']) {
    const { writes } = world({ result: (name, q, r) => name === table && q.exactCount ? { ...r, count: 20001 } : r });
    refused(await report(), 'PERIOD_STATS_READ_INCOMPLETE');
    assert.deepEqual(writes, []);
  }
});
test('short backend pages, missing count, null data and changing counts fail closed', async () => {
  for (const mode of ['short', 'no-count', 'null-data', 'changing-count', 'duplicate-id']) {
    const { db } = world({ result: (table, q, r) => {
      if (table !== 'accounting_customers') return r;
      if (mode === 'short') return { ...r, data: r.data.slice(0, 10) };
      if (mode === 'no-count') return { ...r, count: null };
      if (mode === 'null-data') return { ...r, data: null };
      if (q.rng?.[0] === 1000 && mode === 'changing-count') return { ...r, count: r.count + 1 };
      if (q.rng?.[0] === 1000 && mode === 'duplicate-id') return { ...r, data: [{ id: '000000' }] };
      return r;
    } });
    db.t.accounting_customers = Array.from({ length: 1001 }, (_, i) => ({ id: String(i).padStart(6, '0') }));
    refused(await report(), 'PERIOD_STATS_READ_INCOMPLETE');
  }
});
test('unpaginated ancillary truncation is not swallowed by legacy fallbacks', async () => {
  for (const table of ['expense_categories', 'party_opening_balances', 'paid_through_parties']) {
    world({ result: (name, q, r) => name === table && q.exactCount ? { ...r, count: 1001 } : r });
    refused(await report(), 'PERIOD_STATS_READ_INCOMPLETE');
  }
});
test('later-page bank error cannot become a successful partial report through the spending catch', async () => {
  const { db, writes } = world({ result: (table, q, r) => table === 'bank_transactions' && q.rng?.[0] === 1000
    ? { data: null, count: null, error: { message: 'Synthetic page read failed' } } : r });
  db.t.bank_transactions = Array.from({ length: 1001 }, (_, i) => bank(String(i).padStart(6, '0')));
  refused(await report(), 'PERIOD_STATS_READ_INCOMPLETE');
  assert.deepEqual(writes, []);
});
test('CAD-only, mixed USD/CAD, missing, blank and malformed currency return no USD figures', async () => {
  for (const currency of ['CAD', null, undefined, '', 'usd', 'unknown']) {
    for (const mixed of [false, true]) {
      const { db, writes } = world();
      db.t.bank_transactions = [bank('other', { iso_currency: currency })].concat(mixed ? [bank('usd')] : []);
      refused(await report(), 'PERIOD_STATS_CURRENCY_UNSUPPORTED', 422);
      assert.deepEqual(writes, []);
    }
  }
});
test('excluded pending, duplicate, other-company and unrelated prior-month rows do not veto USD', async () => {
  const { db } = world();
  db.t.bank_transactions.push(bank('pending', { pending: true, iso_currency: null }),
    bank('duplicate', { review_status: 'duplicate', iso_currency: 'CAD' }),
    bank('other-company', { wave_business_id: 'OTHER', iso_currency: 'EUR' }),
    bank('old', { date: '2025-03-01', posted_date: '2025-03-01', iso_currency: 'CAD' }));
  const result = await report();
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.spending.total_out, 10);
});
test('historical funding dependency with foreign currency cannot enter USD funds calculations', async () => {
  const { db } = world();
  db.t.bank_transactions.push(bank('old-funding', { date: '2025-03-01', posted_date: '2025-03-01',
    iso_currency: 'CAD', third_party_payer: 'NextTrade Industries' }));
  refused(await report(), 'PERIOD_STATS_CURRENCY_UNSUPPORTED', 422);
});
test('bill summaries and payments cannot be labeled USD for CAD or unknown bill currency', async () => {
  for (const currency of ['CAD', null, undefined, '']) {
    for (const mode of ['bill', 'payment']) {
      const { db, writes } = world();
      db.t.vendor_bills = [{ id: 'foreign-bill', vendor_name: 'Synthetic vendor', record_status: 'active',
        bill_date: mode === 'bill' ? '2026-06-01' : '2025-02-01', total_amount: 250, currency }];
      db.t.vendor_bill_payments = mode === 'payment' ? [{ id: 'payment', bill_id: 'foreign-bill',
        amount: 100, paid_date: '2026-06-12', voided: false }] : [];
      refused(await report(), 'PERIOD_STATS_CURRENCY_UNSUPPORTED', 422);
      assert.deepEqual(writes, []);
    }
  }
});
test('unrelated older CAD bills and voided payments do not block current USD summaries', async () => {
  const { db } = world();
  db.t.vendor_bills = [
    { id: 'old-cad', record_status: 'active', bill_date: '2025-02-01', total_amount: 250, currency: 'CAD' },
    { id: 'current-usd', record_status: 'active', bill_date: '2026-06-01', total_amount: 80, currency: 'USD' },
  ];
  db.t.vendor_bill_payments = [{ id: 'voided', bill_id: 'old-cad', amount: 100, paid_date: '2026-06-12', voided: true }];
  const result = await report();
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.spending.total_out, 10);
});
test('a current bill payment without its bill has unknown currency, not an assumed USD amount', async () => {
  const { db } = world();
  db.t.vendor_bill_payments = [{ id: 'orphan', bill_id: 'missing', amount: 100, paid_date: '2026-06-12', voided: false }];
  refused(await report(), 'PERIOD_STATS_CURRENCY_UNSUPPORTED', 422);
});
test('2025 remains queryable and unverified; other bill actions keep their existing reads', async () => {
  const { db, calls } = world();
  db.t.bank_transactions = [bank('old', { date: '2025-03-01', posted_date: '2025-03-01' })];
  const result = await report({ from: '2025-01-01', to: '2025-12-31' });
  assert.equal(result.status, 200);
  assert.equal(result.body.spending.total_out, 10);
  assert.equal(result.body.history_coverage.status, 'unverified');
  calls.length = 0;
  assert.equal((await report({ action: 'paid_through_parties' })).status, 200);
  assert.equal(calls.some(call => call.count), false);
});
test('actual PostgREST chaining preserves select fields, filters, exact count and stable order', async () => {
  const calls = [];
  const db = createClient('https://sdk.invalid', 'synthetic', { auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (url, options) => {
      calls.push({ url: new URL(url), headers: new Headers(options.headers) });
      return new Response(JSON.stringify([{ id: 'one', amount_abs: 1, iso_currency: 'USD' }]),
        { status: 200, headers: { 'content-type': 'application/json', 'content-range': '0-0/1' } });
    } } });
  const guard = createPeriodStatsReadSafety(db);
  const result = await guard.db.from('bank_transactions').select('id,amount_abs')
    .eq('wave_business_id', US).order('date').range(0, 999);
  assert.equal(result.error, null);
  assert.equal(calls.length, 1);
  assert.match(calls[0].headers.get('prefer'), /count=exact/);
  assert.equal(calls[0].url.searchParams.get('wave_business_id'), 'eq.' + US);
  assert.match(calls[0].url.searchParams.get('select'), /iso_currency/);
  assert.match(calls[0].url.searchParams.get('order'), /date.asc,id.asc/);
  guard.assertComplete();
});
test('actual SDK managed-sales RPC pagination refuses a capped financial source', async () => {
  const db = createClient('https://sdk.invalid', 'synthetic', { auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (url, options) => {
      assert.match(new Headers(options.headers).get('prefer'), /count=exact/);
      return new Response('[]', { status: 200, headers: { 'content-type': 'application/json', 'content-range': '*/20001' } });
    } } });
  const guard = createPeriodStatsReadSafety(db);
  const result = await guard.db.rpc('hub_nextrade_managed_sales_lines', { p_through: '2026-06-30' }).order('date').range(0, 999);
  assert.equal(result.error.code, 'PERIOD_STATS_READ_INCOMPLETE');
  assert.throws(() => guard.assertComplete(), /20,000/);
});
test('history warning renders and accompanies CSVs without changing amounts or source arrays', () => {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const { HistoryCoverageNotice, historyCoverageCsv } = require('../src/components/PeriodStatsTab.jsx');
  const coverage = { status: 'unverified', complete: false };
  const html = renderToStaticMarkup(React.createElement(HistoryCoverageNotice, { coverage }));
  assert.match(html, /role="status"/);
  assert.match(html, /Historical coverage is unverified/);
  assert.match(html, /not a complete filing package/);
  const lines = ['amount_usd', '10.00'];
  assert.deepEqual(historyCoverageCsv(lines, coverage).slice(0, 2), lines);
  assert.match(historyCoverageCsv(lines, coverage).at(-1), /WARNING: Historical coverage/);
  assert.deepEqual(lines, ['amount_usd', '10.00']);
  assert.equal(renderToStaticMarkup(React.createElement(HistoryCoverageNotice, {})), '');
  const source = require('node:fs').readFileSync(path.join(root, 'src/components/PeriodStatsTab.jsx'), 'utf8');
  assert.doesNotMatch(source, /this statement covers the whole period|and this statement is complete/);
});
